import { randomBytes } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { averageMinutes, canRecall, canTransfer, estimateWait, isOpenNow, localParts, mean, minutesBetween, nextSeq, positionAhead, queueFull, throughputPerHour, validPrefix, validTime, type TicketStatus } from "@/lib/rules";

export class QueueError extends Error {
  constructor(
    public code: "INVALID" | "NOT_FOUND" | "CLOSED" | "QUEUE_FULL" | "INACTIVE" | "COUNTER_BUSY" | "NOTHING_WAITING" | "BAD_STATE" | "MAX_CALLS" | "WRONG_COUNTER" | "SAME_SERVICE" | "DUPLICATE",
    public detail?: string,
  ) {
    super(code);
  }
}

type Tx = Prisma.TransactionClient;
export const DEFAULT_HOURS = [0, 1, 2, 3, 4, 5, 6].map((dow) => ({ dow, opens: "08:00", closes: "18:00", closed: dow === 0 }));
const inTx = <T>(fn: (tx: Tx) => Promise<T>) => db.$transaction(fn, { maxWait: 15_000, timeout: 30_000 });
const lock = (tx: Tx, key: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
const log = (tx: Tx, actor: string, action: string, entity: string, entityId?: string, detail?: string) => tx.activityLog.create({ data: { actor, action, entity, entityId, detail } });
const dayDate = (d: string) => new Date(`${d}T00:00:00.000Z`);

export async function getSettings() {
  return (await db.setting.findUnique({ where: { id: 1 } })) ?? { id: 1, timezone: "Europe/Brussels", maxWaiting: 40, maxCalls: 3, displayTitle: "Now serving", displayNext: 5, announcement: "" };
}
export async function getHours() {
  const rows = await db.openingHour.findMany();
  return DEFAULT_HOURS.map((h) => rows.find((r) => r.dow === h.dow) ?? h);
}
/** The queue day in the venue's time zone ("YYYY-MM-DD"). */
export const queueDay = async (now: Date) => localParts(now, (await getSettings()).timezone).date;

/**
 * Issues a ticket for a service. Only while the venue is open and the queue is not full. The number is the next one of the day for that service
 * (the first is 101) and is taken under a lock, so simultaneous kiosks never hand out the same number.
 */
export async function issueTicket(serviceTypeId: string, now = new Date()) {
  const settings = await getSettings();
  if (!isOpenNow(now, settings.timezone, await getHours())) throw new QueueError("CLOSED");
  const date = localParts(now, settings.timezone).date;
  const token = randomBytes(18).toString("base64url");
  return inTx(async (tx) => {
    const service = await tx.serviceType.findUnique({ where: { id: serviceTypeId } });
    if (!service) throw new QueueError("NOT_FOUND");
    if (!service.active) throw new QueueError("INACTIVE");
    await lock(tx, `tickets:${service.prefix}:${date}`);
    const waiting = await tx.ticket.count({ where: { serviceTypeId, queueDate: dayDate(date), status: "WAITING" } });
    if (queueFull(waiting, settings.maxWaiting)) throw new QueueError("QUEUE_FULL");
    const max = await tx.ticket.aggregate({ where: { prefix: service.prefix, queueDate: dayDate(date) }, _max: { seq: true } });
    const t = await tx.ticket.create({ data: { prefix: service.prefix, seq: nextSeq(max._max.seq), queueDate: dayDate(date), serviceTypeId, token, issuedAt: now, queuedAt: now } });
    await log(tx, "kiosk", "ticket.issued", "Ticket", t.id, `${t.prefix}${t.seq}`);
    return t;
  });
}

/**
 * A counter calls the next ticket: the oldest waiting ticket among the services the counter handles. The claim is one atomic
 * UPDATE ... FOR UPDATE SKIP LOCKED, so two counters calling at the same moment always get different tickets, and a counter that
 * still has a called or served ticket cannot call another one.
 */
export async function callNext(counterId: string, actor: string, now = new Date()) {
  const settings = await getSettings();
  const date = localParts(now, settings.timezone).date;
  return inTx(async (tx) => {
    await lock(tx, `counter:${counterId}`);
    const counter = await tx.counter.findUnique({ where: { id: counterId }, include: { services: true } });
    if (!counter) throw new QueueError("NOT_FOUND");
    if (!counter.active) throw new QueueError("INACTIVE");
    if ((await tx.ticket.count({ where: { counterId, status: { in: ["CALLED", "SERVING"] } } })) > 0) throw new QueueError("COUNTER_BUSY");
    const services = counter.services.map((s) => s.serviceTypeId);
    if (services.length === 0) throw new QueueError("NOTHING_WAITING");
    const rows = await tx.$queryRaw<{ id: string }[]>`
      UPDATE "Ticket" SET "status" = 'CALLED', "counterId" = ${counterId}, "calledAt" = ${now}, "callCount" = 1
      WHERE "id" = (
        SELECT "id" FROM "Ticket"
        WHERE "status" = 'WAITING' AND "queueDate" = ${dayDate(date)} AND "serviceTypeId" = ANY(${services})
        ORDER BY "queuedAt", "id" FOR UPDATE SKIP LOCKED LIMIT 1
      )
      RETURNING "id"`;
    if (rows.length === 0) throw new QueueError("NOTHING_WAITING");
    const t = await tx.ticket.findUniqueOrThrow({ where: { id: rows[0].id } });
    await log(tx, actor, "ticket.called", "Ticket", t.id, `${t.prefix}${t.seq} -> ${counter.name}`);
    return t;
  });
}

async function loadTicket(id: string) {
  const t = await db.ticket.findUnique({ where: { id } });
  if (!t) throw new QueueError("NOT_FOUND");
  return t;
}

/** The called customer has arrived: start serving. */
export async function startServing(ticketId: string, actor: string, now = new Date()) {
  const t = await loadTicket(ticketId);
  const res = await db.ticket.updateMany({ where: { id: ticketId, status: "CALLED" }, data: { status: "SERVING", startedAt: now } });
  if (res.count === 0) throw new QueueError("BAD_STATE");
  await db.activityLog.create({ data: { actor, action: "ticket.serving", entity: "Ticket", entityId: ticketId, detail: `${t.prefix}${t.seq}` } });
}

/** Call the same ticket again (the customer did not come). After `maxCalls` calls it has to be skipped. */
export async function recall(ticketId: string, actor: string, now = new Date()) {
  const settings = await getSettings();
  const t = await loadTicket(ticketId);
  if (t.status !== "CALLED") throw new QueueError("BAD_STATE");
  if (!canRecall(t.callCount, settings.maxCalls)) throw new QueueError("MAX_CALLS");
  const res = await db.ticket.updateMany({ where: { id: ticketId, status: "CALLED", callCount: t.callCount }, data: { callCount: { increment: 1 }, calledAt: now } });
  if (res.count === 0) throw new QueueError("BAD_STATE");
  await db.activityLog.create({ data: { actor, action: "ticket.recalled", entity: "Ticket", entityId: ticketId, detail: `${t.prefix}${t.seq} call ${t.callCount + 1}` } });
}

/** The called customer did not show up: skip the ticket. */
export async function skip(ticketId: string, actor: string) {
  const t = await loadTicket(ticketId);
  const res = await db.ticket.updateMany({ where: { id: ticketId, status: "CALLED" }, data: { status: "SKIPPED" } });
  if (res.count === 0) throw new QueueError("BAD_STATE");
  await db.activityLog.create({ data: { actor, action: "ticket.skipped", entity: "Ticket", entityId: ticketId, detail: `${t.prefix}${t.seq}` } });
}

export async function complete(ticketId: string, actor: string, now = new Date()) {
  const t = await loadTicket(ticketId);
  const res = await db.ticket.updateMany({ where: { id: ticketId, status: "SERVING" }, data: { status: "COMPLETED", completedAt: now } });
  if (res.count === 0) throw new QueueError("BAD_STATE");
  await db.activityLog.create({ data: { actor, action: "ticket.completed", entity: "Ticket", entityId: ticketId, detail: `${t.prefix}${t.seq}` } });
}

/**
 * Moves a ticket to another service queue (e.g. the customer needs a different counter). The ticket keeps its number and goes to the back
 * of the new queue. Allowed while waiting, called or being served.
 */
export async function transfer(ticketId: string, toServiceTypeId: string, actor: string, now = new Date()) {
  return inTx(async (tx) => {
    const t = await tx.ticket.findUnique({ where: { id: ticketId } });
    if (!t) throw new QueueError("NOT_FOUND");
    if (!canTransfer(t.status as TicketStatus)) throw new QueueError("BAD_STATE");
    if (t.serviceTypeId === toServiceTypeId) throw new QueueError("SAME_SERVICE");
    const to = await tx.serviceType.findUnique({ where: { id: toServiceTypeId } });
    if (!to) throw new QueueError("NOT_FOUND");
    if (!to.active) throw new QueueError("INACTIVE");
    const res = await tx.ticket.updateMany({
      where: { id: ticketId, status: t.status },
      data: { serviceTypeId: toServiceTypeId, status: "WAITING", counterId: null, queuedAt: now, calledAt: null, startedAt: null, callCount: 0, transferCount: { increment: 1 } },
    });
    if (res.count === 0) throw new QueueError("BAD_STATE");
    await log(tx, actor, "ticket.transferred", "Ticket", ticketId, `${t.prefix}${t.seq} -> ${to.prefix}`);
  });
}

/** The customer leaves the queue from their ticket page (only while waiting). */
export async function cancelByToken(token: string) {
  const t = await db.ticket.findUnique({ where: { token } });
  if (!t) throw new QueueError("NOT_FOUND");
  const res = await db.ticket.updateMany({ where: { id: t.id, status: "WAITING" }, data: { status: "CANCELLED" } });
  if (res.count === 0) throw new QueueError("BAD_STATE");
  await db.activityLog.create({ data: { actor: "customer", action: "ticket.cancelled", entity: "Ticket", entityId: t.id, detail: `${t.prefix}${t.seq}` } });
}

/** Average service duration in minutes for a service (last 7 days), or its default until enough have been measured. */
async function serviceAverage(serviceTypeId: string, fallback: number, now: Date) {
  const since = new Date(now.getTime() - 7 * 86_400_000);
  const done = await db.ticket.findMany({ where: { serviceTypeId, status: "COMPLETED", completedAt: { gte: since } }, select: { startedAt: true, completedAt: true }, orderBy: { completedAt: "asc" } });
  return averageMinutes(done.filter((d) => d.startedAt && d.completedAt).map((d) => minutesBetween(d.startedAt!, d.completedAt!)), fallback);
}

/** Everything the customer's ticket page shows. The wait is an estimate and is only given while the ticket is waiting. */
export async function ticketView(token: string, now = new Date()) {
  const t = await db.ticket.findUnique({ where: { token }, include: { serviceType: true, counter: true } });
  if (!t) return null;
  let ahead = 0;
  let estimate: number | null = null;
  if (t.status === "WAITING") {
    const waiting = await db.ticket.findMany({ where: { serviceTypeId: t.serviceTypeId, queueDate: t.queueDate, status: "WAITING" }, select: { id: true, queuedAt: true } });
    ahead = positionAhead(t, waiting);
    const open = await db.counter.count({ where: { active: true, services: { some: { serviceTypeId: t.serviceTypeId } } } });
    estimate = estimateWait(ahead, await serviceAverage(t.serviceTypeId, t.serviceType.defaultMinutes, now), open);
  }
  return { ticket: t, ahead, estimate };
}

/** What the public display shows: tickets being called or served with their counter, and the next waiting numbers. No personal data exists to leak. */
export async function displayData(now = new Date()) {
  const settings = await getSettings();
  const date = localParts(now, settings.timezone).date;
  const [active, waiting] = await Promise.all([
    db.ticket.findMany({ where: { queueDate: dayDate(date), status: { in: ["CALLED", "SERVING"] } }, include: { counter: { select: { name: true } } }, orderBy: { calledAt: "desc" } }),
    db.ticket.findMany({ where: { queueDate: dayDate(date), status: "WAITING" }, select: { prefix: true, seq: true }, orderBy: [{ queuedAt: "asc" }, { id: "asc" }], take: settings.displayNext }),
  ]);
  return {
    settings,
    serving: active.map((t) => ({ label: `${t.prefix}${t.seq}`, counter: t.counter?.name ?? "", status: t.status as "CALLED" | "SERVING", calledAt: t.calledAt })),
    next: waiting.map((t) => `${t.prefix}${t.seq}`),
  };
}

/** Dashboard numbers for the venue's current day, plus the last 7 days. */
export async function stats(now = new Date()) {
  const settings = await getSettings();
  const date = localParts(now, settings.timezone).date;
  const today = dayDate(date);
  const [waiting, completedToday, serving, week] = await Promise.all([
    db.ticket.count({ where: { queueDate: today, status: "WAITING" } }),
    db.ticket.findMany({ where: { queueDate: today, status: "COMPLETED" }, select: { startedAt: true, completedAt: true } }),
    db.ticket.count({ where: { queueDate: today, status: { in: ["CALLED", "SERVING"] } } }),
    db.ticket.findMany({ where: { queueDate: { gte: dayDate(new Date(today.getTime() - 6 * 86_400_000).toISOString().slice(0, 10)), lte: today }, status: { in: ["COMPLETED", "SKIPPED", "CANCELLED"] } }, select: { queueDate: true, status: true, startedAt: true, completedAt: true } }),
  ]);
  const durations = completedToday.filter((d) => d.startedAt && d.completedAt).map((d) => minutesBetween(d.startedAt!, d.completedAt!));
  const days = Array.from({ length: 7 }, (_, i) => new Date(today.getTime() - (6 - i) * 86_400_000).toISOString().slice(0, 10));
  return {
    waiting, serving, completedToday: completedToday.length, avgMinutes: mean(durations),
    perHour: throughputPerHour(completedToday.map((c) => c.completedAt!).filter(Boolean), now),
    history: days.map((day) => {
      const rows = week.filter((r) => r.queueDate.toISOString().slice(0, 10) === day);
      const done = rows.filter((r) => r.status === "COMPLETED");
      return { day, completed: done.length, skipped: rows.filter((r) => r.status === "SKIPPED").length, avgMinutes: mean(done.filter((r) => r.startedAt && r.completedAt).map((r) => minutesBetween(r.startedAt!, r.completedAt!))) };
    }),
  };
}

// ---- Setup (owner) ----

export const serviceInput = z.object({
  prefix: z.string().trim().toUpperCase(),
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(200).default(""),
  defaultMinutes: z.number().int().min(1).max(240),
});

export async function createService(raw: unknown, actor: string) {
  const p = serviceInput.safeParse(raw);
  if (!p.success || !validPrefix(p.data.prefix)) throw new QueueError("INVALID");
  const i = p.data;
  if (await db.serviceType.findUnique({ where: { prefix: i.prefix } })) throw new QueueError("DUPLICATE", i.prefix);
  const desc = i.description || i.name;
  return db.$transaction(async (tx) => {
    const s = await tx.serviceType.create({ data: { prefix: i.prefix, nameEn: i.name, nameNl: i.name, nameFr: i.name, descEn: desc, descNl: desc, descFr: desc, defaultMinutes: i.defaultMinutes, sortOrder: 99 } });
    await log(tx, actor, "service.created", "ServiceType", s.id, i.prefix);
    return s;
  });
}

export async function updateService(id: string, i: { defaultMinutes: number; active: boolean }, actor: string) {
  if (!Number.isInteger(i.defaultMinutes) || i.defaultMinutes < 1 || i.defaultMinutes > 240) throw new QueueError("INVALID");
  if (!(await db.serviceType.findUnique({ where: { id } }))) throw new QueueError("NOT_FOUND");
  await db.$transaction([db.serviceType.update({ where: { id }, data: i }), db.activityLog.create({ data: { actor, action: "service.updated", entity: "ServiceType", entityId: id, detail: `${i.defaultMinutes} min, active ${i.active}` } })]);
}

export async function createCounter(name: string, serviceIds: string[], actor: string) {
  const n = name.trim();
  if (n.length < 2 || n.length > 40) throw new QueueError("INVALID");
  if (await db.counter.findUnique({ where: { name: n } })) throw new QueueError("DUPLICATE", n);
  const found = await db.serviceType.count({ where: { id: { in: serviceIds } } });
  if (found !== new Set(serviceIds).size) throw new QueueError("NOT_FOUND");
  return db.$transaction(async (tx) => {
    const c = await tx.counter.create({ data: { name: n, services: { create: [...new Set(serviceIds)].map((serviceTypeId) => ({ serviceTypeId })) } } });
    await log(tx, actor, "counter.created", "Counter", c.id, n);
    return c;
  });
}

/** Sets which services a counter handles and whether it is open. A counter with a ticket in progress cannot be closed. */
export async function updateCounter(id: string, i: { serviceIds: string[]; active: boolean }, actor: string) {
  const counter = await db.counter.findUnique({ where: { id } });
  if (!counter) throw new QueueError("NOT_FOUND");
  if (!i.active && (await db.ticket.count({ where: { counterId: id, status: { in: ["CALLED", "SERVING"] } } })) > 0) throw new QueueError("COUNTER_BUSY");
  const ids = [...new Set(i.serviceIds)];
  if ((await db.serviceType.count({ where: { id: { in: ids } } })) !== ids.length) throw new QueueError("NOT_FOUND");
  await db.$transaction([
    db.counterService.deleteMany({ where: { counterId: id } }),
    db.counterService.createMany({ data: ids.map((serviceTypeId) => ({ counterId: id, serviceTypeId })) }),
    db.counter.update({ where: { id }, data: { active: i.active } }),
    db.activityLog.create({ data: { actor, action: "counter.updated", entity: "Counter", entityId: id, detail: `${ids.length} service(s), active ${i.active}` } }),
  ]);
}

export async function updateHours(rows: { dow: number; opens: string; closes: string; closed: boolean }[], actor: string) {
  for (const r of rows) if (!Number.isInteger(r.dow) || r.dow < 0 || r.dow > 6 || !validTime(r.opens) || !validTime(r.closes) || (!r.closed && r.closes <= r.opens)) throw new QueueError("INVALID");
  await db.$transaction([
    ...rows.map((r) => db.openingHour.upsert({ where: { dow: r.dow }, update: r, create: r })),
    db.activityLog.create({ data: { actor, action: "hours.updated", entity: "OpeningHour" } }),
  ]);
}

export async function updateSettings(i: { maxWaiting: number; maxCalls: number; displayTitle: string; displayNext: number; announcement: string }, actor: string) {
  const title = i.displayTitle.trim();
  if (!Number.isInteger(i.maxWaiting) || i.maxWaiting < 1 || i.maxWaiting > 500 || !Number.isInteger(i.maxCalls) || i.maxCalls < 1 || i.maxCalls > 10 || !Number.isInteger(i.displayNext) || i.displayNext < 1 || i.displayNext > 12 || title.length < 2 || title.length > 40 || i.announcement.length > 200) throw new QueueError("INVALID");
  const data = { maxWaiting: i.maxWaiting, maxCalls: i.maxCalls, displayTitle: title, displayNext: i.displayNext, announcement: i.announcement.trim() };
  await db.$transaction([db.setting.upsert({ where: { id: 1 }, update: data, create: { id: 1, ...data } }), db.activityLog.create({ data: { actor, action: "settings.updated", entity: "Setting", entityId: "1" } })]);
}

/** What the kiosk shows per service: how many are waiting and the estimated wait for a new ticket (an estimate, never a promise). */
export async function kioskInfo(now = new Date()) {
  const settings = await getSettings();
  const date = localParts(now, settings.timezone).date;
  const [services, open] = await Promise.all([
    db.serviceType.findMany({ where: { active: true }, orderBy: { sortOrder: "asc" } }),
    isOpenNow(now, settings.timezone, await getHours()),
  ]);
  const rows = await Promise.all(
    services.map(async (s) => {
      const [waiting, counters, avg] = await Promise.all([
        db.ticket.count({ where: { serviceTypeId: s.id, queueDate: dayDate(date), status: "WAITING" } }),
        db.counter.count({ where: { active: true, services: { some: { serviceTypeId: s.id } } } }),
        serviceAverage(s.id, s.defaultMinutes, now),
      ]);
      return { service: s, waiting, estimate: estimateWait(waiting, avg, counters) };
    }),
  );
  return { open, rows };
}
