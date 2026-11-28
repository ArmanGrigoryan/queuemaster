import Link from "next/link";
import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../../dictionaries";
import { callNextAction, completeAction, recallAction, skipAction, startAction, transferAction } from "../actions";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Flash } from "@/components/Flash";
import { db } from "@/lib/db";
import { getSettings, queueDay } from "@/lib/queue";
import { requireUser } from "@/lib/session";
import { pick } from "@/lib/site";

export const dynamic = "force-dynamic";

export default async function Console({ params, searchParams }: PageProps<"/[lang]/admin/console">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  await requireUser(lang);
  const sp = await searchParams;
  const d = await getDictionary(lang);
  const t = d.admin.console;
  const counters = await db.counter.findMany({ where: { active: true }, include: { services: true }, orderBy: { name: "asc" } });
  const counter = counters.find((c) => c.id === sp.counter) ?? null;
  const [settings, today] = [await getSettings(), await queueDay(new Date())];
  const services = await db.serviceType.findMany({ where: { active: true }, orderBy: { sortOrder: "asc" } });
  const counts = await db.ticket.groupBy({ by: ["serviceTypeId"], where: { queueDate: new Date(`${today}T00:00:00Z`), status: "WAITING" }, _count: true });
  const current = counter ? await db.ticket.findFirst({ where: { counterId: counter.id, status: { in: ["CALLED", "SERVING"] } }, include: { serviceType: true } }) : null;
  return (
    <div>
      <AutoRefresh seconds={4} />
      <h1 className="text-3xl font-bold">{t.title}</h1>
      <Flash sp={sp} errors={d.admin.errors} ok={t.done} />
      {counters.length === 0 ? <p className="mt-4 text-muted">{t.noCounters}</p> : (
        <form method="get" className="mt-4 flex flex-wrap items-end gap-3">
          <div><label className="label" htmlFor="counter">{t.pickCounter}</label>
            <select id="counter" name="counter" defaultValue={counter?.id ?? ""} className="field">{counters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
          <button className="btn btn-ghost">{t.open}</button>
        </form>
      )}

      {counter && (
        <section className="card mt-6" aria-label={counter.name} data-testid="console">
          <h2 className="text-xl font-bold">{counter.name} · {t.current}</h2>
          {!current ? (
            <>
              <p className="mt-2 text-muted" data-testid="idle">{t.idle}</p>
              <form action={callNextAction.bind(null, lang, counter.id)} className="mt-3"><button className="btn" data-testid="call-next">{t.callNext}</button></form>
            </>
          ) : (
            <div className="mt-3" data-testid="current-ticket" data-status={current.status}>
              <p className="font-display text-6xl font-bold" data-testid="current-number">{current.prefix}{current.seq}</p>
              <p className="text-muted">{pick(current.serviceType, "name", lang)} · {current.status === "CALLED" ? t.called : t.servingNow}</p>
              {current.status === "CALLED" && <p className="text-sm">{t.calls.replace("{n}", String(current.callCount)).replace("{max}", String(settings.maxCalls))}</p>}
              <div className="mt-3 flex flex-wrap items-end gap-2">
                {current.status === "CALLED" && <>
                  <form action={startAction.bind(null, lang, counter.id, current.id)}><button className="btn" data-testid="start">{t.startServing}</button></form>
                  <form action={recallAction.bind(null, lang, counter.id, current.id)}><button className="btn btn-ghost" data-testid="recall">{t.recall}</button></form>
                  <form action={skipAction.bind(null, lang, counter.id, current.id)}><button className="btn btn-ghost" data-testid="skip">{t.skip}</button></form>
                </>}
                {current.status === "SERVING" && <form action={completeAction.bind(null, lang, counter.id, current.id)}><button className="btn" data-testid="complete">{t.complete}</button></form>}
                <form action={transferAction.bind(null, lang, counter.id, current.id)} className="flex items-end gap-2" aria-label={t.transfer}>
                  <div><label className="label" htmlFor="to">{t.transfer}</label>
                    <select id="to" name="to" className="field">{services.filter((s) => s.id !== current.serviceTypeId).map((s) => <option key={s.id} value={s.id}>{s.prefix} · {pick(s, "name", lang)}</option>)}</select></div>
                  <button className="btn btn-ghost" data-testid="transfer">{t.transferGo}</button>
                </form>
              </div>
            </div>
          )}
        </section>
      )}

      <h2 className="mt-8 text-xl font-bold">{t.queues}</h2>
      <ul className="mt-2 grid gap-2 sm:grid-cols-3">
        {services.map((s) => (
          <li key={s.id} className="card py-2" data-testid={`queue-${s.prefix}`}><strong>{s.prefix}</strong> · {pick(s, "name", lang)}<p className="text-sm text-muted">{t.waitingCount.replace("{n}", String(counts.find((c) => c.serviceTypeId === s.id)?._count ?? 0))}</p></li>
        ))}
      </ul>
      <p className="mt-6"><Link className="underline" href={`/${lang}/display`}>{d.nav.display}</Link></p>
    </div>
  );
}
