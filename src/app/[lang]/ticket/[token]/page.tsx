import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getDictionary, hasLocale } from "../../dictionaries";
import { AutoRefresh } from "@/components/AutoRefresh";
import { QueueError, cancelByToken, ticketView } from "@/lib/queue";
import { pick } from "@/lib/site";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function TicketPage({ params, searchParams }: PageProps<"/[lang]/ticket/[token]">) {
  const { lang, token } = await params;
  if (!hasLocale(lang)) notFound();
  const sp = await searchParams;
  const d = await getDictionary(lang);
  const t = d.ticket;
  const v = await ticketView(token);
  if (!v) notFound();
  const { ticket: k, ahead, estimate } = v;
  const label = `${k.prefix}${k.seq}`;
  const status = k.status;
  const counter = k.counter?.name ?? "";

  async function leave() {
    "use server";
    try {
      await cancelByToken(token);
    } catch (e) {
      if (!(e instanceof QueueError)) throw e;
    }
    redirect(`/${lang}/ticket/${token}`);
  }

  return (
    <div className="mx-auto max-w-lg px-4 py-10">
      <AutoRefresh seconds={3} />
      <h1 className="text-3xl font-bold">{t.title}</h1>
      <div className={`card mt-4 text-center ${status === "CALLED" ? "border-4 border-brass" : ""}`} data-testid="ticket-card" data-status={status}>
        <p className="text-sm uppercase tracking-widest text-muted">{t.number}</p>
        <p className="font-display text-7xl font-bold" data-testid="ticket-number">{label}</p>
        <p className="mt-1 text-muted">{pick(k.serviceType, "name", lang)}</p>
        <p className="mt-3 text-xl font-semibold" data-testid="ticket-status">{t.statuses[status]}</p>
        {status === "WAITING" && (
          <>
            <p className="mt-2" data-testid="ticket-ahead">{ahead === 0 ? t.aheadNone : t.ahead.replace("{n}", String(ahead))}</p>
            {estimate != null && ahead > 0 && <p className="mt-1" data-testid="ticket-estimate">{t.estimate.replace("{m}", String(estimate))}</p>}
            <p className="mt-1 text-xs text-muted">{t.estimateNote}</p>
          </>
        )}
        {status === "CALLED" && (
          <div className="mt-3 rounded bg-brass p-4 text-white" role="alert" data-testid="ticket-called">
            <p className="text-xl font-bold">{t.yourTurn.replace("{counter}", counter)}</p>
            <p className="mt-1 text-sm">{t.yourTurnNote.replace("{n}", String(k.callCount))}</p>
          </div>
        )}
        {status === "SERVING" && <p className="mt-2" data-testid="ticket-serving">{t.serving.replace("{counter}", counter)}</p>}
        {status === "COMPLETED" && <p className="mt-2">{t.completed}</p>}
        {status === "SKIPPED" && <p className="mt-2 text-danger">{t.skipped}</p>}
        {status === "CANCELLED" && <p className="mt-2">{t.cancelled}</p>}
        {k.transferCount > 0 && status === "WAITING" && <p className="mt-2 text-sm text-muted">{t.transferred.replace("{service}", pick(k.serviceType, "name", lang))}</p>}
      </div>
      {status === "WAITING" && (
        <form action={leave} className="mt-4"><button className="btn btn-ghost" data-testid="leave">{t.leave}</button></form>
      )}
      {sp.new && <p className="mt-4 text-sm text-ok" role="status">{t.keep} <span className="break-all font-mono">/{lang}/ticket/{token}</span></p>}
      <p className="mt-4 text-sm text-muted">{t.refresh} {t.demoNote}</p>
    </div>
  );
}
