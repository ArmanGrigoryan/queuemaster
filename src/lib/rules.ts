// Pure queue rules (no database access) so they are easy to test. Times are Date objects (UTC instants); durations are minutes.

export type TicketStatus = "WAITING" | "CALLED" | "SERVING" | "COMPLETED" | "SKIPPED" | "CANCELLED";

export const FIRST_SEQ = 101;
/** The next ticket number in a service's day: the first ticket is 101. */
export const nextSeq = (maxSeq: number | null) => (maxSeq == null ? FIRST_SEQ : maxSeq + 1);
export const ticketLabel = (prefix: string, seq: number) => `${prefix}${seq}`;
export const validPrefix = (p: string) => /^[A-Z]{1,2}$/.test(p);

export const isActive = (s: TicketStatus) => s === "WAITING" || s === "CALLED" || s === "SERVING";

// ---- State machine ----

export type MoveCheck = "OK" | "BAD_TRANSITION";
/** WAITING -> CALLED -> SERVING -> COMPLETED; a called ticket can be skipped (no-show); a waiting ticket can be cancelled. */
export function checkMove(from: TicketStatus, to: TicketStatus): MoveCheck {
  const ok: Record<TicketStatus, TicketStatus[]> = {
    WAITING: ["CALLED", "CANCELLED"],
    CALLED: ["SERVING", "SKIPPED"],
    SERVING: ["COMPLETED"],
    COMPLETED: [],
    SKIPPED: [],
    CANCELLED: [],
  };
  return ok[from].includes(to) ? "OK" : "BAD_TRANSITION";
}

/** A ticket can be moved to another service queue while it is waiting, called or being served. */
export const canTransfer = (s: TicketStatus) => s === "WAITING" || s === "CALLED" || s === "SERVING";
/** A called ticket can be called again until it has been called `maxCalls` times; then it has to be skipped. */
export const canRecall = (callCount: number, maxCalls: number) => callCount < maxCalls;
export const queueFull = (waiting: number, maxWaiting: number) => waiting >= maxWaiting;

// ---- Waiting estimate ----

/** Average of the most recent service durations in minutes (at most `window` of them); `fallback` while there are fewer than `min`. */
export function averageMinutes(durations: number[], fallback: number, min = 3, window = 20): number {
  const recent = durations.slice(-window).filter((d) => d > 0);
  if (recent.length < min) return fallback;
  return Math.round((recent.reduce((s, d) => s + d, 0) / recent.length) * 10) / 10;
}

/**
 * Estimated wait in whole minutes for a ticket with `ahead` tickets in front of it: ahead x average service time, shared by the counters that are open.
 * This is only an estimate; the app always labels it that way.
 */
export function estimateWait(ahead: number, avgMinutes: number, openCounters: number): number {
  if (ahead <= 0) return 0;
  return Math.ceil((ahead * avgMinutes) / Math.max(1, openCounters));
}

/** Tickets ahead of mine in the same queue: waiting tickets that entered the queue earlier (ties broken by id). */
export function positionAhead(me: { queuedAt: Date; id: string }, waiting: { queuedAt: Date; id: string }[]): number {
  return waiting.filter((t) => t.id !== me.id && (t.queuedAt < me.queuedAt || (t.queuedAt.getTime() === me.queuedAt.getTime() && t.id < me.id))).length;
}

// ---- Opening hours (venue time zone) ----

export type Hours = { dow: number; opens: string; closes: string; closed: boolean };

/** Local weekday (0 = Sunday), "HH:MM" and date in a time zone. */
export function localParts(now: Date, tz: string) {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hourCycle: "h23", weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  const p: Record<string, string> = {};
  for (const x of f.formatToParts(now)) if (x.type !== "literal") p[x.type] = x.value;
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
  return { dow, time: `${p.hour}:${p.minute}`, date: `${p.year}-${p.month}-${p.day}` };
}

/** Open from the opening time up to (not including) the closing time, unless the day is marked closed. */
export function isOpenNow(now: Date, tz: string, hours: Hours[]): boolean {
  const { dow, time } = localParts(now, tz);
  const h = hours.find((x) => x.dow === dow);
  return !!h && !h.closed && time >= h.opens && time < h.closes;
}

export const validTime = (t: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

// ---- Statistics ----

/** Whole minutes between two instants, with one decimal. */
export const minutesBetween = (a: Date, b: Date) => Math.round(((b.getTime() - a.getTime()) / 60_000) * 10) / 10;

/** Completed tickets per hour over the last `hours` hours. */
export function throughputPerHour(completedAt: Date[], now: Date, hours = 1): number {
  const since = now.getTime() - hours * 3_600_000;
  return Math.round((completedAt.filter((t) => t.getTime() > since && t <= now).length / hours) * 10) / 10;
}

/** The mean of a list of numbers (0 for an empty list), one decimal. */
export const mean = (xs: number[]) => (xs.length === 0 ? 0 : Math.round((xs.reduce((s, x) => s + x, 0) / xs.length) * 10) / 10);

export const slugify = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
