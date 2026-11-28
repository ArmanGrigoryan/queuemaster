import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../dictionaries";
import { AutoRefresh } from "@/components/AutoRefresh";
import { displayData } from "@/lib/queue";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Display", robots: { index: false, follow: false } };

/** The public display screen: called numbers with their counter and the next numbers. It shows no personal data (none is stored). */
export default async function Display({ params }: PageProps<"/[lang]/display">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  const d = await getDictionary(lang);
  const t = d.display;
  const data = await displayData();
  return (
    <div className="mx-auto max-w-5xl px-4 py-8" data-testid="display">
      <AutoRefresh seconds={3} />
      <h1 className="text-5xl font-bold">{data.settings.displayTitle || t.title}</h1>
      {data.settings.announcement && <p className="mt-3 rounded border border-line bg-white p-4 text-2xl" role="status" data-testid="announcement">{data.settings.announcement}</p>}
      {data.serving.length === 0 ? <p className="mt-8 text-2xl text-muted">{t.none}</p> : (
        <ul className="mt-6 grid gap-4 md:grid-cols-2" data-testid="serving-list">
          {data.serving.map((s) => (
            <li key={s.label} className={`card flex items-center justify-between gap-4 ${s.status === "CALLED" ? "border-4 border-brass" : ""}`} data-testid="serving-row" data-status={s.status}>
              <span className="font-display text-6xl font-bold" data-testid="serving-number">{s.label}</span>
              <span className="text-right"><span className="block text-sm uppercase tracking-widest text-muted">{t.counter}</span><span className="block text-3xl font-semibold" data-testid="serving-counter">{s.counter}</span><span className="block text-sm text-muted">{s.status === "CALLED" ? t.called : t.serving}</span></span>
            </li>
          ))}
        </ul>
      )}
      <h2 className="mt-10 text-3xl font-bold">{t.next}</h2>
      {data.next.length === 0 ? <p className="mt-3 text-xl text-muted">{t.noneNext}</p> : (
        <ul className="mt-3 flex flex-wrap gap-3" data-testid="next-list">{data.next.map((n) => <li key={n} className="rounded border border-line bg-white px-5 py-3 font-display text-3xl font-bold" data-testid="next-number">{n}</li>)}</ul>
      )}
      <p className="mt-10 text-sm text-muted">{t.updated} · {t.privacy}</p>
    </div>
  );
}
