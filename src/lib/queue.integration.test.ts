import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { QueueError, callNext, cancelByToken, complete, createCounter, createService, displayData, issueTicket, recall, skip, startServing, stats, ticketView, transfer, updateCounter, updateHours, updateService, updateSettings } from "@/lib/queue";

// All times are in 2040 ("now" is passed in), so these tests can never touch the demo tickets (which are for the real current day).
const WED = new Date("2040-01-04T10:00:00Z"); // a Wednesday, 11:00 in Brussels: open
const SUN = new Date("2040-01-08T10:00:00Z"); // a Sunday: closed
const at = (min: number, base = WED) => new Date(base.getTime() + min * 60_000);
const base = Date.now() % 20;
const tag = String.fromCharCode(65 + base);
const serviceIds: string[] = [];
const counterIds: string[] = [];
let n = 0; // names
let p = 0; // prefixes
let original: Awaited<ReturnType<typeof db.setting.findUnique>> = null;

/** A new service with a unique two-letter prefix. */
async function service(defaultMinutes = 8) {
  const prefix = String.fromCharCode(65 + ((base + Math.floor(p / 26)) % 26)) + String.fromCharCode(65 + (p++ % 26)); // two letters, unique per call
  const s = await createService({ prefix, name: `Test service ${prefix}`, defaultMinutes }, "test");
  serviceIds.push(s.id);
  return s;
}
async function counter(services: string[]) {
  const c = await createCounter(`Test counter ${tag}${n++}`, services, "test");
  counterIds.push(c.id);
  return c.id;
}
const issue = (serviceId: string, now = WED) => issueTicket(serviceId, now);
const label = (t: { prefix: string; seq: number }) => `${t.prefix}${t.seq}`;

beforeAll(async () => {
  original = await db.setting.findUnique({ where: { id: 1 } });
  await updateSettings({ maxWaiting: 40, maxCalls: 3, displayTitle: "Now serving", displayNext: 5, announcement: "" }, "test");
});
afterAll(async () => {
  await db.ticket.deleteMany({ where: { serviceTypeId: { in: serviceIds } } });
  await db.counter.deleteMany({ where: { id: { in: counterIds } } });
  await db.serviceType.deleteMany({ where: { id: { in: serviceIds } } });
  await db.activityLog.deleteMany({ where: { actor: { in: ["test", "kiosk", "customer"] } } });
  if (original) await db.setting.update({ where: { id: 1 }, data: { maxWaiting: original.maxWaiting, maxCalls: original.maxCalls, displayTitle: original.displayTitle, displayNext: original.displayNext, announcement: original.announcement } });
  await db.$disconnect();
});

describe("issuing tickets", () => {
  it("numbers start at 101 and count up per service", async () => {
    const a = await service();
    const b = await service();
    const t1 = await issue(a.id);
    const t2 = await issue(a.id);
    const t3 = await issue(b.id);
    expect([t1.seq, t2.seq, t3.seq]).toEqual([101, 102, 101]);
    expect(label(t2)).toBe(`${a.prefix}102`);
    expect(t1.status).toBe("WAITING");
  });
  it("10 simultaneous kiosks never hand out the same number", async () => {
    const s = await service();
    const tickets = await Promise.all(Array.from({ length: 10 }, () => issue(s.id)));
    expect(tickets.map((t) => t.seq).sort((x, y) => x - y)).toEqual([101, 102, 103, 104, 105, 106, 107, 108, 109, 110]);
  });
  it("no tickets while the venue is closed, for inactive services, or when the queue is full", async () => {
    const s = await service();
    // Sunday is closed (set explicitly, so the test does not depend on the demo hours) and restored afterwards.
    const sunday = await db.openingHour.findUnique({ where: { dow: 0 } });
    await updateHours([{ dow: 0, opens: "09:00", closes: "17:00", closed: true }], "test");
    try {
      await expect(issue(s.id, SUN)).rejects.toMatchObject({ code: "CLOSED" });
    } finally {
      await updateHours([sunday ?? { dow: 0, opens: "08:00", closes: "18:00", closed: true }], "test");
    }
    await expect(issue("nope")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await updateService(s.id, { defaultMinutes: 8, active: false }, "test");
    await expect(issue(s.id)).rejects.toMatchObject({ code: "INACTIVE" });
    await updateService(s.id, { defaultMinutes: 8, active: true }, "test");
    await updateSettings({ maxWaiting: 2, maxCalls: 3, displayTitle: "Now serving", displayNext: 5, announcement: "" }, "test");
    try {
      await issue(s.id);
      await issue(s.id);
      await expect(issue(s.id)).rejects.toMatchObject({ code: "QUEUE_FULL" });
    } finally {
      await updateSettings({ maxWaiting: 40, maxCalls: 3, displayTitle: "Now serving", displayNext: 5, announcement: "" }, "test");
    }
  });
});

describe("calling tickets", () => {
  it("the oldest waiting ticket among the counter's services is called first", async () => {
    const a = await service();
    const b = await service();
    const other = await service();
    const t1 = await issue(a.id, at(0));
    const t2 = await issue(b.id, at(1));
    await issue(other.id, at(2));
    const c = await counter([a.id, b.id]); // does not handle `other`
    const first = await callNext(c, "test", WED);
    expect(first.id).toBe(t1.id);
    expect([first.status, first.counterId, first.callCount]).toEqual(["CALLED", c, 1]);
    await expect(callNext(c, "test", WED)).rejects.toMatchObject({ code: "COUNTER_BUSY" }); // still has a ticket in progress
    await skip(first.id, "test");
    expect((await callNext(c, "test", WED)).id).toBe(t2.id);
  });
  it("a counter with nothing waiting (or no services) gets a clear answer", async () => {
    const s = await service();
    const c = await counter([s.id]);
    await expect(callNext(c, "test", WED)).rejects.toMatchObject({ code: "NOTHING_WAITING" });
    const empty = await counter([]);
    await expect(callNext(empty, "test", WED)).rejects.toMatchObject({ code: "NOTHING_WAITING" });
    await expect(callNext("nope", "test", WED)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("four counters calling at once for one waiting ticket: exactly one gets it", async () => {
    const s = await service();
    await issue(s.id);
    const cs = await Promise.all([1, 2, 3, 4].map(() => counter([s.id])));
    const results = await Promise.allSettled(cs.map((c) => callNext(c, "test", WED)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected").every((r) => (r as PromiseRejectedResult).reason.code === "NOTHING_WAITING")).toBe(true);
  });
  it("two counters calling at once for two tickets get different tickets", async () => {
    const s = await service();
    await issue(s.id, at(0));
    await issue(s.id, at(1));
    const [c1, c2] = await Promise.all([counter([s.id]), counter([s.id])]);
    const [a, b] = await Promise.all([callNext(c1, "test", WED), callNext(c2, "test", WED)]);
    expect(a.id).not.toBe(b.id);
    expect(new Set([a.seq, b.seq])).toEqual(new Set([101, 102]));
  });
  it("one counter pressing 'call next' three times at once is given one ticket", async () => {
    const s = await service();
    for (let i = 0; i < 3; i++) await issue(s.id, at(i));
    const c = await counter([s.id]);
    const results = await Promise.allSettled([1, 2, 3].map(() => callNext(c, "test", WED)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.ticket.count({ where: { counterId: c, status: "CALLED" } })).toBe(1);
  });
  it("an inactive counter cannot call", async () => {
    const s = await service();
    await issue(s.id);
    const c = await counter([s.id]);
    await updateCounter(c, { serviceIds: [s.id], active: false }, "test");
    await expect(callNext(c, "test", WED)).rejects.toMatchObject({ code: "INACTIVE" });
  });
});

describe("serving, recalling, skipping and completing", () => {
  it("called -> serving -> completed with timestamps; no skipping steps", async () => {
    const s = await service();
    const t = await issue(s.id);
    const c = await counter([s.id]);
    await expect(startServing(t.id, "test")).rejects.toMatchObject({ code: "BAD_STATE" }); // still waiting
    await callNext(c, "test", WED);
    await expect(complete(t.id, "test")).rejects.toMatchObject({ code: "BAD_STATE" }); // not serving yet
    await startServing(t.id, "test", at(2));
    await expect(startServing(t.id, "test")).rejects.toMatchObject({ code: "BAD_STATE" });
    await expect(skip(t.id, "test")).rejects.toMatchObject({ code: "BAD_STATE" }); // a customer being served cannot be skipped
    await complete(t.id, "test", at(8));
    const done = await db.ticket.findUniqueOrThrow({ where: { id: t.id } });
    expect([done.status, done.startedAt?.toISOString(), done.completedAt?.toISOString()]).toEqual(["COMPLETED", at(2).toISOString(), at(8).toISOString()]);
    await expect(complete(t.id, "test")).rejects.toMatchObject({ code: "BAD_STATE" });
    await issue(s.id);
    await callNext(c, "test", WED); // the counter is free again
  });
  it("a ticket can be recalled until the maximum number of calls, then it has to be skipped", async () => {
    const s = await service();
    const t = await issue(s.id);
    const c = await counter([s.id]);
    await callNext(c, "test", WED); // call 1
    await recall(t.id, "test", at(1)); // call 2
    await recall(t.id, "test", at(2)); // call 3
    expect((await db.ticket.findUniqueOrThrow({ where: { id: t.id } })).callCount).toBe(3);
    await expect(recall(t.id, "test")).rejects.toMatchObject({ code: "MAX_CALLS" });
    await skip(t.id, "test");
    await expect(recall(t.id, "test")).rejects.toMatchObject({ code: "BAD_STATE" });
    expect((await db.ticket.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("SKIPPED");
  });
});

describe("transfer", () => {
  it("moves the ticket to the back of another queue, keeps its number and frees the counter", async () => {
    const a = await service();
    const b = await service();
    const t = await issue(a.id, at(0));
    const ca = await counter([a.id]);
    const cb = await counter([b.id]);
    const early = await issue(b.id, at(1));
    await callNext(ca, "test", WED);
    await startServing(t.id, "test", at(2));
    await transfer(t.id, b.id, "test", at(3)); // allowed while being served
    const moved = await db.ticket.findUniqueOrThrow({ where: { id: t.id } });
    expect([moved.status, moved.serviceTypeId, moved.counterId, moved.prefix, moved.seq, moved.transferCount, moved.callCount]).toEqual(["WAITING", b.id, null, a.prefix, 101, 1, 0]);
    expect((await callNext(cb, "test", WED)).id).toBe(early.id); // the earlier ticket of queue b goes first
    await skip(early.id, "test");
    expect((await callNext(cb, "test", WED)).id).toBe(t.id); // then the transferred ticket
    await callNext(ca, "test", WED).catch((e) => expect(e).toMatchObject({ code: "NOTHING_WAITING" })); // counter a is free again
  });
  it("rejects the same service, inactive or unknown services and finished tickets", async () => {
    const a = await service();
    const b = await service();
    const t = await issue(a.id);
    await expect(transfer(t.id, a.id, "test")).rejects.toMatchObject({ code: "SAME_SERVICE" });
    await expect(transfer(t.id, "nope", "test")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await updateService(b.id, { defaultMinutes: 8, active: false }, "test");
    await expect(transfer(t.id, b.id, "test")).rejects.toMatchObject({ code: "INACTIVE" });
    await updateService(b.id, { defaultMinutes: 8, active: true }, "test");
    const c = await counter([a.id]);
    await callNext(c, "test", WED);
    await startServing(t.id, "test");
    await complete(t.id, "test");
    await expect(transfer(t.id, b.id, "test")).rejects.toMatchObject({ code: "BAD_STATE" });
  });
});

describe("the customer's ticket", () => {
  it("position and estimate follow the queue; the estimate disappears once the ticket is called", async () => {
    const s = await service(10);
    const t1 = await issue(s.id, at(0));
    await issue(s.id, at(1));
    const t3 = await issue(s.id, at(2));
    const c = await counter([s.id]);
    const v = await ticketView(t3.token, WED);
    expect([v?.ahead, v?.estimate]).toEqual([2, 20]); // 2 ahead x 10 min (the service default) / 1 open counter
    await callNext(c, "test", WED); // t1 is called
    expect((await ticketView(t3.token, WED))?.ahead).toBe(1);
    const called = await ticketView(t1.token, WED);
    expect([called?.ticket.status, called?.estimate, called?.ticket.counter?.name]).toEqual(["CALLED", null, `Test counter ${tag}${n - 1}`]);
    expect(await ticketView("not-a-token", WED)).toBeNull();
  });
  it("the estimate uses the measured average once enough tickets have been served", async () => {
    const s = await service(30); // a default that is far off
    const c = await counter([s.id]);
    for (let i = 0; i < 3; i++) {
      const t = await issue(s.id, at(i));
      await callNext(c, "test", WED);
      await startServing(t.id, "test", at(10 + i * 10));
      await complete(t.id, "test", at(14 + i * 10)); // 4 minutes each
    }
    const w = await issue(s.id, at(100));
    await issue(s.id, at(101));
    const last = await issue(s.id, at(102));
    const v = await ticketView(last.token, at(120));
    expect(v?.ahead).toBe(2);
    expect(v?.estimate).toBe(8); // 2 x measured 4 min, not 2 x 30
    expect(w.status).toBe("WAITING");
  });
  it("the customer can leave the queue only while waiting", async () => {
    const s = await service();
    const t = await issue(s.id);
    await cancelByToken(t.token);
    expect((await db.ticket.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("CANCELLED");
    await expect(cancelByToken(t.token)).rejects.toMatchObject({ code: "BAD_STATE" });
    const u = await issue(s.id);
    const c = await counter([s.id]);
    await callNext(c, "test", WED);
    await expect(cancelByToken(u.token)).rejects.toMatchObject({ code: "BAD_STATE" });
    await expect(cancelByToken("nope")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("public display and statistics", () => {
  it("the display shows called tickets with their counter and the next numbers, and nothing personal", async () => {
    const FRI = new Date("2040-01-06T10:00:00Z"); // used only by this test, so older waiting tickets do not fill the list
    const s = await service();
    const t1 = await issue(s.id, at(0, FRI));
    await issue(s.id, at(1, FRI));
    await issue(s.id, at(2, FRI));
    const c = await counter([s.id]);
    await callNext(c, "test", FRI);
    const data = await displayData(FRI);
    const mine = data.serving.find((x) => x.label === label(t1));
    expect(mine).toMatchObject({ counter: expect.stringContaining("Test counter"), status: "CALLED" });
    expect(data.next).toContain(`${s.prefix}102`);
    expect(data.next).not.toContain(label(t1)); // already called, no longer "next"
    expect(Object.keys(mine!).sort()).toEqual(["calledAt", "counter", "label", "status"]); // no token, no id, nothing personal
    expect(data.next.length).toBeLessThanOrEqual(data.settings.displayNext);
    expect(JSON.stringify(data)).not.toContain(t1.token);
  });
  it("dashboard numbers: waiting, served, average duration and history for the day", async () => {
    const THU = new Date("2040-01-05T10:00:00Z"); // used only by this test
    const s = await service();
    const c = await counter([s.id]);
    for (let i = 0; i < 2; i++) {
      const t = await issue(s.id, at(i, THU));
      await callNext(c, "test", THU);
      await startServing(t.id, "test", at(10 + i * 20, THU));
      await complete(t.id, "test", at(16 + i * 20, THU)); // 6 minutes each
    }
    await issue(s.id, at(60, THU));
    const st = await stats(at(90, THU));
    expect([st.waiting, st.completedToday, st.avgMinutes]).toEqual([1, 2, 6]);
    expect(st.history).toHaveLength(7);
    expect(st.history.at(-1)).toMatchObject({ day: "2040-01-05", completed: 2, avgMinutes: 6 });
    expect(st.perHour).toBeGreaterThanOrEqual(0);
  });
});

describe("setup", () => {
  it("validates services, counters, hours and settings", async () => {
    const s = await service();
    await expect(createService({ prefix: "abc", name: "Bad", defaultMinutes: 5 }, "test")).rejects.toMatchObject({ code: "INVALID" });
    await expect(createService({ prefix: s.prefix, name: "Duplicate", defaultMinutes: 5 }, "test")).rejects.toMatchObject({ code: "DUPLICATE" });
    await expect(createService({ prefix: "ZZ", name: "x", defaultMinutes: 5 }, "test")).rejects.toMatchObject({ code: "INVALID" });
    await expect(createCounter("x", [s.id], "test")).rejects.toMatchObject({ code: "INVALID" });
    await expect(createCounter(`Test counter ${tag}-x`, ["nope"], "test")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(updateService(s.id, { defaultMinutes: 0, active: true }, "test")).rejects.toMatchObject({ code: "INVALID" });
    await expect(updateHours([{ dow: 1, opens: "18:00", closes: "09:00", closed: false }], "test")).rejects.toMatchObject({ code: "INVALID" });
    await expect(updateHours([{ dow: 9, opens: "09:00", closes: "17:00", closed: false }], "test")).rejects.toMatchObject({ code: "INVALID" });
    await expect(updateSettings({ maxWaiting: 0, maxCalls: 3, displayTitle: "Now serving", displayNext: 5, announcement: "" }, "test")).rejects.toMatchObject({ code: "INVALID" });
    await expect(updateSettings({ maxWaiting: 40, maxCalls: 3, displayTitle: "x", displayNext: 5, announcement: "" }, "test")).rejects.toBeInstanceOf(QueueError);
  });
  it("a counter with a ticket in progress cannot be closed", async () => {
    const s = await service();
    await issue(s.id);
    const c = await counter([s.id]);
    await callNext(c, "test", WED);
    await expect(updateCounter(c, { serviceIds: [s.id], active: false }, "test")).rejects.toMatchObject({ code: "COUNTER_BUSY" });
  });
});
