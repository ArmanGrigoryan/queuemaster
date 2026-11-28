# QueueMaster

A demo digital queue: customers choose a service on a kiosk or phone and get a ticket number with an **estimated** wait; a live ticket page follows their place; a public display shows called and next numbers; staff call, recall, skip, serve, complete and transfer tickets from a counter console.

All organisations, services and data are fictional. Tickets are anonymous: no name, email or phone number is ever stored.

## Live updates: documented polling fallback (no WebSockets)
The demo runs on serverless hosting, which does not keep WebSocket connections open. Instead the customer ticket page and the public display refresh themselves every **3 seconds**, the staff console every 4 seconds and the dashboard every 5 seconds (a small client component that calls Next.js `router.refresh()` while the tab is visible). The Playwright test proves the behaviour: after a staff member presses *Call next*, the display and the customer's ticket page change **without the test reloading them**.

## Features

**Public**
- Kiosk/mobile page (home, EN/NL/FR): services with how many are waiting and an estimated wait (labelled as an estimate), **Get a ticket**. Tickets are numbered per service and day (A101, A102, …). Tickets cannot be issued while closed or when a queue is full.
- Ticket page (`/{lang}/ticket/{token}`): number, status (waiting / your turn / being served / done / skipped / left), tickets ahead, estimated wait (only while waiting), an in-app "It is your turn – go to counter X" banner, a note when the ticket was transferred, and **Leave the queue**.
- Public display (`/{lang}/display`): the called/served numbers with their counter, the next numbers, and an optional announcement. It shows only ticket numbers.
- SEO: only the kiosk page is public content (sitemap lists it); tickets, display, admin and login are `noindex`.

**Staff console and admin (`/{lang}/admin`, login required, roles OWNER / STAFF)**
- Console: choose a counter, **Call next**, **Start serving**, **Call again** (recall), **Skip** (no-show), **Complete**, **Transfer** to another service queue; waiting count per service.
- Dashboard: waiting now, called/being served, completed today, average service time, completed in the last hour, and a 7-day history. Today's tickets list; activity log (owner).
- Owner setup: services (letters, default minutes, active), counters and the services each handles, **opening hours per weekday**, queue rules (maximum waiting per service, maximum calls before skip), and display settings (title, how many next numbers, announcement).

**Rules (tested)**
- Ticket numbers: first of the day is 101, then 102, …; 10 simultaneous kiosks never share a number (advisory lock per service and day).
- *Call next* is one atomic `UPDATE … FOR UPDATE SKIP LOCKED`: 4 counters calling at once for one waiting ticket → exactly one gets it; 2 counters for 2 tickets get different ones; a counter with a ticket in progress cannot call another (3 simultaneous presses → one ticket).
- The oldest waiting ticket among the counter's services goes first; a transferred ticket keeps its number and joins the back of the new queue.
- State machine: waiting → called → serving → completed; called → skipped; waiting → cancelled. A ticket can be called again until the maximum number of calls (default 3), then it must be skipped. A counter with a ticket in progress cannot be closed.
- Wait estimate = tickets ahead × average service time ÷ open counters. The average comes from the last 20 services (last 7 days) and falls back to the service's default minutes until 3 have been measured.
- Opening hours are in the venue's time zone (Europe/Brussels): open from the opening time up to, not including, the closing time.

## Stack
Next.js 16 (App Router) · TypeScript · Tailwind CSS 4 · PostgreSQL + Prisma 7 · Auth.js v5 · Zod · Vitest · Playwright. Dictionary i18n with a key-parity check.

## Run locally
```bash
npm install
cp .env.example .env        # fill in DATABASE_URL, DIRECT_URL, AUTH_SECRET
npx prisma migrate deploy
npx prisma db seed          # demo data; also resets it
npm run dev
```
Demo logins (fake): `owner@queuemaster.demo` (owner), `staff@queuemaster.demo` (counter staff), password `demo1234`. The demo is open round the clock; change the hours under *Services & counters* to see the closed screen.

## Tests
```bash
npx vitest run              # 14 rule unit tests + 20 integration tests (use the configured database)
npm run build && npx playwright test
BASE_URL=https://your-deployment.vercel.app npx playwright test
node scripts/check-i18n.mjs
```

## Deploy
Vercel (Hobby) + Neon (free Postgres). Set `DATABASE_URL`, `DIRECT_URL`, `AUTH_SECRET`, `AUTH_TRUST_HOST=true`, `NEXT_PUBLIC_SITE_URL`.

## Limitations
Polling instead of WebSockets (up to ~3 s delay); no SMS/email/push notifications (only the in-app banner on the open ticket page); counters are chosen in the console, not tied to a staff account; stale waiting tickets from earlier days are not carried over (each day starts empty); service names are entered once for all languages.
