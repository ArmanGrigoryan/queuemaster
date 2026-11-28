import "dotenv/config";
import pg from "pg";

/** Removes the services, counters and tickets an e2e run created and restores the display announcement and opening hours. */
export async function cleanup() {
  const c = new pg.Client({ connectionString: process.env.DIRECT_URL ?? process.env.DATABASE_URL });
  await c.connect();
  try {
    await c.query(`delete from "Ticket" where prefix in (select prefix from "ServiceType" where "nameEn" like 'E2E%')`);
    await c.query(`delete from "Counter" where name like 'E2E%'`);
    await c.query(`delete from "ServiceType" where "nameEn" like 'E2E%'`);
    await c.query(`update "Setting" set announcement = '', "displayNext" = 5 where id = 1`);
    await c.query(`update "OpeningHour" set closed = false, opens = '00:00', closes = '23:59'`);
  } finally {
    await c.end();
  }
}
