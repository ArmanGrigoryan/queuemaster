# PROJECT_STATUS – 17 QueueMaster

**Status:** complete except the limitations below.

## Links
- Repo: https://github.com/ArmanGrigoryan/queuemaster (branch `main`)
- Live demo: https://queuemaster-beta.vercel.app (Vercel Hobby + Neon free Postgres)
- Demo logins (fake): `owner@queuemaster.demo` (owner), `staff@queuemaster.demo` (counter staff), password `demo1234`

## Architecture
Same foundation as 01-16, new domain: ServiceType (letters, default minutes), Counter and CounterService, Ticket (anonymous; number never changes on transfer), OpeningHour, Setting (queue rules and display). Pure rules in `src/lib/rules.ts` (ticket numbers, state machine, recall limit, wait estimate and average, position in queue, opening hours in the venue's time zone, statistics helpers); `src/lib/queue.ts` is the service layer (advisory-locked numbering, atomic call-next with `SKIP LOCKED`, guarded status changes, transfer, display and dashboard queries, setup). A CHECK constraint keeps each ticket's timestamps and counter consistent with its status.

## Real-time approach
**Documented polling fallback**, not WebSockets (serverless hosting): the ticket page and display refresh every 3 s, console 4 s, dashboard 5 s. Verified by the e2e test (display and customer ticket change after a staff action with no manual reload).

## Verified (actually run)
- `npx vitest run`: 34 passed (14 rules incl. 101-based numbering, every allowed and refused transition, estimate maths with rounding and fallbacks, position ties, opening hours in winter/summer and at the exact open/close minute, closed days; 20 integration: numbering, 10 simultaneous kiosks get 10 distinct numbers, closed/inactive/full refusals, oldest-first call across a counter's services, busy counter, 4 counters racing for one ticket -> exactly one, 2 counters/2 tickets -> distinct, 3 simultaneous presses by one counter -> one ticket, inactive counter, full serving flow with timestamps, no skipping steps, recall up to the maximum then skip, transfer keeps number and goes to the back of the new queue (also while serving), transfer refusals, ticket view with position and estimate, measured average replaces the default, customer leaves only while waiting, display exposes only label/counter/status, dashboard numbers and history, setup validation, counter in progress cannot be closed).
- Playwright e2e locally: 5 passed (EN/NL/FR kiosk, display, sitemap/robots/404; login guard and owner-only setup; owner creates two services and two counters; the demo workflow: tickets 101-104 with "3 ahead" and a 27 min estimate, call from the console, display and customer page update by themselves, recall, serve, complete, no-show skip, transfer to another queue with the number unchanged and called by the second counter, customer leaves the queue and vanishes from the display, nothing personal on the display; dashboard numbers and 7-day history, closed screen after closing today's hours, announcement on the display).
- Playwright e2e against the production URL: 5 passed.
- `npm run build`, `npx tsc --noEmit`, `npx eslint src prisma` clean; `node scripts/check-i18n.mjs` ok.

## Known limitations
- Polling, so updates can lag by up to about 3 seconds. No SMS/email/push; "notifications" are the in-app banner on the open ticket page.
- Counters are chosen in the console (not tied to a staff account); a day starts empty (old waiting tickets are not carried over). The demo seed is open 24/7 so it can be tried at any time.
- Service names are entered once for all languages. Accessibility audit / Lighthouse not run; layouts not screenshot-reviewed.
- Demo and production share one Neon database; `npx prisma db seed` resets it.

## Next action
Project 18 (KitchenLive).
