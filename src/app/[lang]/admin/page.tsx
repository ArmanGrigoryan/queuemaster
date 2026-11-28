import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../dictionaries";
import { AutoRefresh } from "@/components/AutoRefresh";
import { stats } from "@/lib/queue";
import { requireUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function Dashboard({ params, searchParams }: PageProps<"/[lang]/admin">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  await requireUser(lang);
  const sp = await searchParams;
  const d = await getDictionary(lang);
  const t = d.admin.dashboard;
  const s = await stats();
  const cards: [string, string, string][] = [
    [t.waiting, String(s.waiting), "stat-waiting"],
    [t.serving, String(s.serving), "stat-serving"],
    [t.completed, String(s.completedToday), "stat-completed"],
    [t.avg, String(s.avgMinutes), "stat-avg"],
    [t.perHour, String(s.perHour), "stat-perhour"],
  ];
  return (
    <div>
      <AutoRefresh seconds={5} />
      <h1 className="text-3xl font-bold">{t.title}</h1>
      {sp.forbidden && <p className="err mt-3" role="alert">{d.admin.forbidden}</p>}
      <dl className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map(([label, value, id]) => (
          <div key={id} className="card"><dt className="text-sm text-muted">{label}</dt><dd className="mt-1 text-3xl font-bold" data-testid={id}>{value}</dd></div>
        ))}
      </dl>
      <h2 className="mt-8 text-xl font-bold">{t.history}</h2>
      <div className="card mt-2 overflow-x-auto">
        <table className="w-full text-left text-sm" data-testid="history">
          <caption className="sr-only">{t.history}</caption>
          <thead><tr className="border-b border-line"><th className="py-2">{t.day}</th><th className="text-right">{t.completedCol}</th><th className="text-right">{t.skippedCol}</th><th className="text-right">{t.avgCol}</th></tr></thead>
          <tbody>
            {s.history.map((h) => (
              <tr key={h.day} className="border-b border-line"><th scope="row" className="py-2 font-normal"><time dateTime={h.day}>{h.day}</time></th><td className="text-right">{h.completed}</td><td className="text-right">{h.skipped}</td><td className="text-right">{h.avgMinutes}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
