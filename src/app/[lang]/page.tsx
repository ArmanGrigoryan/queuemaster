import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getDictionary, hasLocale } from "./dictionaries";
import { QueueError, issueTicket, kioskInfo } from "@/lib/queue";
import { alternates, pick } from "@/lib/site";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps<"/[lang]">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const d = await getDictionary(lang);
  return { title: d.meta.kioskTitle, description: d.meta.kioskDesc, alternates: alternates(lang) };
}

export default async function Kiosk({ params, searchParams }: PageProps<"/[lang]">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  const sp = await searchParams;
  const d = await getDictionary(lang);
  const t = d.kiosk;
  const { open, rows } = await kioskInfo();
  const err = typeof sp.err === "string" ? (t.errors as Record<string, string>)[sp.err] ?? t.errors.generic : null;

  async function issue(formData: FormData) {
    "use server";
    let token: string;
    try {
      token = (await issueTicket(String(formData.get("service") ?? ""))).token;
    } catch (e) {
      if (e instanceof QueueError) redirect(`/${lang}?err=${e.code}`);
      throw e;
    }
    redirect(`/${lang}/ticket/${token}?new=1`);
  }

  const ld = { "@context": "https://schema.org", "@type": "WebSite", name: "QueueMaster Demo", description: d.meta.kioskDesc };
  return (
    <div className="mx-auto max-w-4xl px-4 py-12">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <h1 className="text-4xl font-bold">{t.title}</h1>
      <p className="mt-2 text-lg text-muted">{t.lead}</p>
      {err && <p className="err mt-4 text-lg" role="alert" data-testid="kiosk-error">{err}</p>}
      {!open && <p className="mt-4 rounded border border-line bg-white p-4 font-semibold" data-testid="kiosk-closed">{t.closed}</p>}
      <ul className="mt-6 grid gap-4 md:grid-cols-3">
        {rows.map(({ service: s, waiting, estimate }) => (
          <li key={s.id} className="card flex flex-col" data-testid={`service-${s.prefix}`}>
            <p className="font-display text-5xl font-bold text-brass" aria-hidden>{s.prefix}</p>
            <h2 className="mt-1 text-xl font-bold">{pick(s, "name", lang)}</h2>
            <p className="mt-1 grow text-sm text-muted">{pick(s, "desc", lang)}</p>
            <p className="mt-3 text-sm" data-testid="waiting">{waiting === 0 ? t.none : t.waiting.replace("{n}", String(waiting))}{waiting > 0 ? ` · ${t.approx.replace("{m}", String(estimate))}` : ""}</p>
            <form action={issue} className="mt-3">
              <input type="hidden" name="service" value={s.id} />
              <button className="btn w-full" disabled={!open} data-testid={`issue-${s.prefix}`}>{t.issue}</button>
            </form>
          </li>
        ))}
      </ul>
      <p className="mt-6 text-sm text-muted">{t.demoNote}</p>
      <p className="mt-2"><Link className="underline" href={`/${lang}/display`}>{t.displayLink}</Link></p>
    </div>
  );
}
