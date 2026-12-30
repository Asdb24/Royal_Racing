import crypto from 'node:crypto';
import type pg from 'pg';
import { withDb } from '../seats-fixture';

const CODE_LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const WAITLIST_STAND = 'finish';

export interface WaitlistDay {
  dayId: number;
  venueId: number;
  standId: number;
  seatIds: number[];
}

const holderOf = (slug: string) => `wl-holder-${slug}`;

function randomOrderCode(): string {
  return `RR${Array.from({ length: 8 }, () => CODE_LETTERS[crypto.randomInt(CODE_LETTERS.length)]).join('')}`;
}

async function loadDay(client: pg.Client, slug: string): Promise<WaitlistDay> {
  const day = await client.query<{ day_id: number; venue_id: number; stand_id: number }>(
    `SELECT rd.id AS day_id, rd.venue_id, st.id AS stand_id
     FROM race_days rd JOIN stands st ON st.venue_id = rd.venue_id
     WHERE rd.slug = $1 AND st.code = $2::stand_code`,
    [slug, WAITLIST_STAND],
  );
  const row = day.rows[0];
  if (!row) throw new Error(`Race day ${slug} has no ${WAITLIST_STAND} stand`);
  const seats = await client.query<{ id: number }>('SELECT id FROM seats WHERE stand_id = $1 ORDER BY id', [row.stand_id]);
  return {
    dayId: Number(row.day_id), venueId: Number(row.venue_id), standId: Number(row.stand_id),
    seatIds: seats.rows.map((s) => Number(s.id)),
  };
}

/** Each test owns its race day, so tests in other files never see its orders or queues. */
export async function resetWaitlistDay(slug: string): Promise<void> {
  await withDb(async (client) => {
    const { dayId } = await loadDay(client, slug);
    await client.query(
      `UPDATE resale_listings
       SET status = 'withdrawn', held_by_order_id = NULL, hold_expires_at = NULL, resolved_at = clock_timestamp()
       WHERE race_day_id = $1 AND status IN ('listed', 'held')`,
      [dayId],
    );
    await client.query(
      `UPDATE ticket_transfers SET status = 'cancelled_by_system', resolved_at = clock_timestamp()
       WHERE status = 'pending' AND ticket_id IN (SELECT id FROM tickets WHERE race_day_id = $1)`,
      [dayId],
    );
    await client.query(
      `UPDATE tickets SET status = 'cancelled', cancelled_at = clock_timestamp()
       WHERE race_day_id = $1 AND status <> 'cancelled'`,
      [dayId],
    );
    await client.query('DELETE FROM seat_claims WHERE race_day_id = $1', [dayId]);
    await client.query('DELETE FROM waitlist_entries WHERE race_day_id = $1', [dayId]);
    await client.query(`UPDATE orders SET status = 'expired' WHERE race_day_id = $1 AND status = 'pending'`, [dayId]);
    await client.query(`UPDATE race_days SET status = 'on_sale' WHERE id = $1`, [dayId]);
  });
}

/** Sells every seat of the stand to one invented buyer, except the first `keepFree`. */
export async function sellOutStand(slug: string, keepFree = 0): Promise<WaitlistDay> {
  return withDb(async (client) => {
    const day = await loadDay(client, slug);
    const holder = holderOf(slug);
    await client.query(
      `INSERT INTO users (id, name, email, email_verified, role, locale)
       VALUES ($1, 'Seat Holder', $2, true, 'customer', 'en') ON CONFLICT (id) DO NOTHING`,
      [holder, `${holder}@royal-test.example`],
    );
    const order = await client.query<{ id: number }>(
      `INSERT INTO orders (code, user_id, race_day_id, status, currency, total_minor, tax_rate_bps, locale, expires_at)
       VALUES ($1, $2, $3, 'paid', 'JPY', 5000, 1000, 'en', clock_timestamp() + interval '1 day') RETURNING id`,
      [randomOrderCode(), holder, day.dayId],
    );
    await client.query(
      `INSERT INTO seat_claims (race_day_id, seat_id, order_id, user_id, state, expires_at)
       SELECT $1, seat_id, $2, $3, 'sold', NULL FROM unnest($4::int[]) AS seat_id`,
      [day.dayId, order.rows[0]!.id, holder, day.seatIds.slice(keepFree)],
    );
    return day;
  });
}

export async function insertWaitlistEntry(day: WaitlistDay, userEmail: string, status: 'waiting' | 'offered'): Promise<void> {
  await withDb(async (client) => {
    const user = await client.query<{ id: string }>('SELECT id FROM users WHERE lower(email) = lower($1)', [userEmail]);
    const userId = user.rows[0]!.id;
    const offered = status === 'offered';
    const entry = await client.query<{ id: number }>(
      `INSERT INTO waitlist_entries (race_day_id, stand_id, venue_id, user_id, quantity, status, offered_price_minor, currency, offer_expires_at, is_demo)
       VALUES ($1, $2, $3, $4, 1, $5::waitlist_status, $6, 'JPY', CASE WHEN $7 THEN clock_timestamp() + interval '25 minutes' END, false) RETURNING id`,
      [day.dayId, day.standId, day.venueId, userId, status, offered ? 5000 : null, offered],
    );
    if (!offered) return;
    await client.query(
      `INSERT INTO seat_claims (race_day_id, seat_id, order_id, waitlist_entry_id, user_id, state, expires_at)
       VALUES ($1, $2, NULL, $3, $4, 'waitlist_held', clock_timestamp() + interval '25 minutes')`,
      [day.dayId, day.seatIds[0]!, entry.rows[0]!.id, userId],
    );
  });
}
