import "dotenv/config";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { localParts } from "../src/lib/rules";

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DIRECT_URL ?? process.env.DATABASE_URL }) });

const services = [
  { prefix: "A", sortOrder: 1, minutes: 6, en: "General information", nl: "Algemene inlichtingen", fr: "Renseignements généraux", dEn: "Quick questions and directions.", dNl: "Snelle vragen en wegwijs.", dFr: "Questions rapides et orientation." },
  { prefix: "B", sortOrder: 2, minutes: 10, en: "Payments and invoices", nl: "Betalingen en facturen", fr: "Paiements et factures", dEn: "Pay a bill or ask about an invoice.", dNl: "Betaal een factuur of stel een vraag erover.", dFr: "Payer une facture ou poser une question." },
  { prefix: "C", sortOrder: 3, minutes: 15, en: "Applications and permits", nl: "Aanvragen en vergunningen", fr: "Demandes et permis", dEn: "Submit or collect an application.", dNl: "Dien een aanvraag in of haal ze af.", dFr: "Déposer ou retirer une demande." },
];

const MIN = 60_000;

async function main() {
  await db.activityLog.deleteMany();
  await db.ticket.deleteMany();
  await db.counterService.deleteMany();
  await db.counter.deleteMany();
  await db.serviceType.deleteMany();
  await db.openingHour.deleteMany();
  await db.setting.deleteMany();
  await db.user.deleteMany();

  const hash = await bcrypt.hash("demo1234", 10);
  await db.user.create({ data: { email: "owner@queuemaster.demo", name: "Demo Owner", passwordHash: hash, role: "OWNER" } });
  await db.user.create({ data: { email: "staff@queuemaster.demo", name: "Demo Counter Staff", passwordHash: hash, role: "STAFF" } });
  const settings = await db.setting.create({ data: { id: 1 } });
  // The demo is open round the clock so it can be tried at any time. Change the hours under Setup to see the closed screen.
  for (let dow = 0; dow < 7; dow++) await db.openingHour.create({ data: { dow, opens: "00:00", closes: "23:59", closed: false } });

  const sv: Record<string, { id: string }> = {};
  for (const s of services) sv[s.prefix] = await db.serviceType.create({ data: { prefix: s.prefix, nameEn: s.en, nameNl: s.nl, nameFr: s.fr, descEn: s.dEn, descNl: s.dNl, descFr: s.dFr, defaultMinutes: s.minutes, sortOrder: s.sortOrder } });
  const c1 = await db.counter.create({ data: { name: "Counter 1", services: { create: [{ serviceTypeId: sv.A.id }, { serviceTypeId: sv.B.id }] } } });
  const c2 = await db.counter.create({ data: { name: "Counter 2", services: { create: [{ serviceTypeId: sv.A.id }, { serviceTypeId: sv.C.id }] } } });
  await db.counter.create({ data: { name: "Counter 3", services: { create: [{ serviceTypeId: sv.B.id }, { serviceTypeId: sv.C.id }] } } });

  const now = Date.now();
  const today = localParts(new Date(now), settings.timezone).date;
  const day = (offset: number) => new Date(`${new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10)}T00:00:00Z`);

  // History: the last six days with completed and skipped tickets (6-14 minutes per service).
  for (let back = 6; back >= 1; back--) {
    const date = day(-back);
    for (const s of services) {
      const n = 6 + ((back * 3 + s.sortOrder * 2) % 7);
      for (let i = 0; i < n; i++) {
        const issued = new Date(date.getTime() + (9 * 60 + i * 20 + s.sortOrder * 3) * MIN);
        const dur = s.minutes + ((i * 7 + back) % 5) - 2;
        const skipped = i % 11 === 10;
        await db.ticket.create({ data: { prefix: s.prefix, seq: 101 + i, queueDate: date, serviceTypeId: sv[s.prefix].id, status: skipped ? "SKIPPED" : "COMPLETED", token: randomBytes(18).toString("base64url"), issuedAt: issued, queuedAt: issued, calledAt: new Date(issued.getTime() + 5 * MIN), startedAt: skipped ? null : new Date(issued.getTime() + 6 * MIN), completedAt: skipped ? null : new Date(issued.getTime() + (6 + dur) * MIN), counterId: skipped || i % 2 ? c1.id : c2.id, callCount: skipped ? 3 : 1 } });
      }
    }
  }

  // Today: some already served, one being served, one called, several waiting.
  const mk = async (prefix: string, seq: number, status: "WAITING" | "CALLED" | "SERVING" | "COMPLETED" | "SKIPPED", minutesAgo: number, counter?: string, dur = 6) => {
    const issued = new Date(now - minutesAgo * MIN);
    await db.ticket.create({
      data: {
        prefix, seq, queueDate: day(0), serviceTypeId: sv[prefix].id, status, token: randomBytes(18).toString("base64url"), issuedAt: issued, queuedAt: issued,
        counterId: status === "WAITING" ? null : counter ?? null, calledAt: status === "WAITING" ? null : new Date(issued.getTime() + 2 * MIN), callCount: status === "WAITING" ? 0 : 1,
        startedAt: status === "SERVING" || status === "COMPLETED" ? new Date(issued.getTime() + 3 * MIN) : null, completedAt: status === "COMPLETED" ? new Date(issued.getTime() + (3 + dur) * MIN) : null,
      },
    });
  };
  await mk("A", 101, "COMPLETED", 55, c1.id, 5);
  await mk("A", 102, "COMPLETED", 48, c2.id, 7);
  await mk("B", 101, "COMPLETED", 44, c1.id, 11);
  await mk("C", 101, "COMPLETED", 40, c2.id, 16);
  await mk("A", 103, "SKIPPED", 30, c1.id);
  await mk("B", 102, "SERVING", 12, c1.id);
  await mk("C", 102, "CALLED", 8, c2.id);
  await mk("A", 104, "WAITING", 7);
  await mk("B", 103, "WAITING", 6);
  await mk("A", 105, "WAITING", 5);
  await mk("C", 103, "WAITING", 3);
  await mk("A", 106, "WAITING", 1);

  console.log(`Seeded: ${services.length} services, 3 counters, 7 opening-hour rows (open round the clock), 6 days of history and today's queue. Logins: owner@queuemaster.demo / staff@queuemaster.demo, password demo1234 (queue day ${today})`);
}

main().finally(() => db.$disconnect());
