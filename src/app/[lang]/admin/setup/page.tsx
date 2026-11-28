import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../../dictionaries";
import { createCounterAction, createServiceAction, hoursAction, rulesAction, updateCounterAction, updateServiceAction } from "../actions";
import { Flash } from "@/components/Flash";
import { db } from "@/lib/db";
import { getHours, getSettings } from "@/lib/queue";
import { requireUser } from "@/lib/session";
import { pick } from "@/lib/site";

export const dynamic = "force-dynamic";

export default async function Setup({ params, searchParams }: PageProps<"/[lang]/admin/setup">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  await requireUser(lang, ["OWNER"]);
  const sp = await searchParams;
  const d = await getDictionary(lang);
  const t = d.admin.setup;
  const [services, counters, hours, s] = await Promise.all([
    db.serviceType.findMany({ orderBy: { sortOrder: "asc" } }),
    db.counter.findMany({ include: { services: true }, orderBy: { name: "asc" } }),
    getHours(),
    getSettings(),
  ]);
  return (
    <div>
      <h1 className="text-3xl font-bold">{t.title}</h1>
      <Flash sp={sp} errors={d.admin.errors} ok={d.admin.console.done} />

      <h2 className="mt-6 text-xl font-bold">{t.services}</h2>
      <ul className="mt-2 grid gap-3">
        {services.map((x) => (
          <li key={x.id} className="card" data-testid={`service-${x.prefix}`}>
            <strong>{x.prefix}</strong> · {pick(x, "name", lang)}
            <form action={updateServiceAction.bind(null, lang, x.id)} className="mt-2 flex flex-wrap items-end gap-3">
              <div><label className="label" htmlFor={`m-${x.id}`}>{t.minutes}</label><input id={`m-${x.id}`} name="minutes" type="number" min={1} max={240} defaultValue={x.defaultMinutes} className="field w-28" /></div>
              <label className="flex min-h-11 items-center gap-2"><input type="checkbox" name="active" defaultChecked={x.active} /> {t.active}</label>
              <button className="btn btn-ghost">{t.save}</button>
            </form>
          </li>
        ))}
      </ul>
      <form action={createServiceAction.bind(null, lang)} className="card mt-3 flex flex-wrap items-end gap-3" aria-label={t.addService}>
        <div><label className="label" htmlFor="ns-prefix">{t.prefix}</label><input id="ns-prefix" name="prefix" className="field w-24 uppercase" required maxLength={2} /></div>
        <div><label className="label" htmlFor="ns-name">{t.name}</label><input id="ns-name" name="name" className="field w-56" required minLength={2} maxLength={60} /></div>
        <div><label className="label" htmlFor="ns-min">{t.minutes}</label><input id="ns-min" name="minutes" type="number" min={1} max={240} defaultValue={8} className="field w-24" required /></div>
        <button className="btn" data-testid="btn-create-service">{t.addService}</button>
      </form>

      <h2 className="mt-10 text-xl font-bold">{t.counters}</h2>
      <ul className="mt-2 grid gap-3">
        {counters.map((c) => (
          <li key={c.id} className="card" data-testid={`counter-${c.name}`}>
            <strong>{c.name}</strong>
            <form action={updateCounterAction.bind(null, lang, c.id)} className="mt-2 flex flex-wrap items-center gap-4">
              {services.map((x) => <label key={x.id} className="flex min-h-11 items-center gap-2"><input type="checkbox" name="service" value={x.id} defaultChecked={c.services.some((cs) => cs.serviceTypeId === x.id)} /> {x.prefix}</label>)}
              <label className="flex min-h-11 items-center gap-2"><input type="checkbox" name="active" defaultChecked={c.active} /> {t.open}</label>
              <button className="btn btn-ghost">{t.save}</button>
            </form>
          </li>
        ))}
      </ul>
      <form action={createCounterAction.bind(null, lang)} className="card mt-3 flex flex-wrap items-center gap-4" aria-label={t.addCounter}>
        <div><label className="label" htmlFor="nc-name">{t.counterName}</label><input id="nc-name" name="name" className="field w-44" required minLength={2} maxLength={40} /></div>
        {services.map((x) => <label key={x.id} className="flex min-h-11 items-center gap-2"><input type="checkbox" name="service" value={x.id} /> {x.prefix}</label>)}
        <button className="btn btn-ghost">{t.addCounter}</button>
      </form>

      <h2 className="mt-10 text-xl font-bold">{t.hours}</h2>
      <p className="text-sm text-muted">{t.hoursNote}</p>
      <form action={hoursAction.bind(null, lang)} className="card mt-2 grid gap-2" aria-label={t.hours}>
        {hours.map((h) => (
          <div key={h.dow} className="flex flex-wrap items-end gap-3" data-testid={`hours-${h.dow}`}>
            <span className="w-28 font-semibold">{d.days[h.dow]}</span>
            <div><label className="label" htmlFor={`o${h.dow}`}>{t.opens}</label><input id={`o${h.dow}`} name={`opens${h.dow}`} type="time" defaultValue={h.opens} className="field" /></div>
            <div><label className="label" htmlFor={`c${h.dow}`}>{t.closes}</label><input id={`c${h.dow}`} name={`closes${h.dow}`} type="time" defaultValue={h.closes} className="field" /></div>
            <label className="flex min-h-11 items-center gap-2"><input type="checkbox" name={`closed${h.dow}`} defaultChecked={h.closed} /> {t.closed}</label>
          </div>
        ))}
        <div><button className="btn" data-testid="btn-save-hours">{t.saveHours}</button></div>
      </form>

      <h2 className="mt-10 text-xl font-bold">{t.rules}</h2>
      <form action={rulesAction.bind(null, lang)} className="card mt-2 grid gap-3 md:grid-cols-2" aria-label={t.rules}>
        <div><label className="label" htmlFor="r-mw">{t.maxWaiting}</label><input id="r-mw" name="maxWaiting" type="number" min={1} max={500} defaultValue={s.maxWaiting} className="field" /></div>
        <div><label className="label" htmlFor="r-mc">{t.maxCalls}</label><input id="r-mc" name="maxCalls" type="number" min={1} max={10} defaultValue={s.maxCalls} className="field" /></div>
        <div><label className="label" htmlFor="r-dt">{t.displayTitle}</label><input id="r-dt" name="displayTitle" defaultValue={s.displayTitle} className="field" maxLength={40} /></div>
        <div><label className="label" htmlFor="r-dn">{t.displayNext}</label><input id="r-dn" name="displayNext" type="number" min={1} max={12} defaultValue={s.displayNext} className="field" /></div>
        <div className="md:col-span-2"><label className="label" htmlFor="r-an">{t.announcement}</label><input id="r-an" name="announcement" defaultValue={s.announcement} className="field" maxLength={200} /></div>
        <div><button className="btn" data-testid="btn-save-rules">{t.saveRules}</button></div>
      </form>
    </div>
  );
}
