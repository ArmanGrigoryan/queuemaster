import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../../dictionaries";
import { AutoRefresh } from "@/components/AutoRefresh";
import { db } from "@/lib/db";
import { queueDay } from "@/lib/queue";
import { requireUser } from "@/lib/session";
import { pick } from "@/lib/site";

export const dynamic = "force-dynamic";

export default async function Tickets({ params }: PageProps<"/[lang]/admin/tickets">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  await requireUser(lang);
  const d = await getDictionary(lang);
  const t = d.admin.tickets;
  const day = await queueDay(new Date());
  const rows = await db.ticket.findMany({ where: { queueDate: new Date(`${day}T00:00:00Z`) }, include: { serviceType: true, counter: { select: { name: true } } }, orderBy: [{ issuedAt: "desc" }], take: 200 });
  return (
    <div>
      <AutoRefresh seconds={8} />
      <h1 className="text-3xl font-bold">{t.title}</h1>
      {rows.length === 0 ? <p className="mt-6 text-muted">{t.empty}</p> : (
        <div className="card mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm" data-testid="tickets">
            <caption className="sr-only">{t.title}</caption>
            <thead><tr className="border-b border-line"><th className="py-2">{t.number}</th><th>{t.service}</th><th>{t.status}</th><th>{t.issued}</th><th>{t.counter}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-line" data-testid="ticket-row" data-status={r.status}>
                  <td className="py-2 font-mono font-semibold">{r.prefix}{r.seq}</td>
                  <td>{pick(r.serviceType, "name", lang)}</td>
                  <td>{d.ticket.statuses[r.status]}</td>
                  <td className="font-mono">{r.issuedAt.toISOString().slice(11, 16)} UTC</td>
                  <td>{r.counter?.name ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
