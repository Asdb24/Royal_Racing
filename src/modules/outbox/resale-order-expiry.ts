import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';

export interface LockedExpiredOrderResale {
  id: number;
  ticket_id: number;
  race_day_id: number;
  seller_user_id: string | null;
  status: string;
  held_by_order_id: number | null;
}

/** Caller holds locks through step 10 (seat_claims). Locks step 11 (tickets) and step 13 (resale_listings). */
export async function lockExpiredOrderResale(
  tdb: Db,
  listingId: number | null,
): Promise<LockedExpiredOrderResale | null> {
  if (listingId === null) return null;
  const [pre] = await queryRows<{ ticket_id: number }>(
    tdb,
    sql`SELECT ticket_id FROM resale_listings WHERE id = ${listingId}`,
  );
  if (pre) {
    await tdb.execute(sql`SELECT id FROM tickets WHERE id = ${Number(pre.ticket_id)} FOR UPDATE`);
  }
  const [rl] = await queryRows<LockedExpiredOrderResale>(
    tdb,
    sql`
      SELECT id, ticket_id, race_day_id, seller_user_id, status, held_by_order_id
      FROM resale_listings
      WHERE id = ${listingId}
      FOR UPDATE
    `,
  );
  return rl ?? null;
}

/** Pure write after clock_timestamp(); caller holds step 11 and step 13 locks via lockExpiredOrderResale. */
export async function releaseExpiredOrderResaleListing(
  tdb: Db,
  orderId: number,
  rl: LockedExpiredOrderResale | null,
  now: Date,
): Promise<void> {
  if (!rl || rl.status !== 'held' || Number(rl.held_by_order_id) !== orderId) return;
  const listingId = Number(rl.id);
  const [day] = await queryRows<{ status: string; first_race_at: Date | string }>(
    tdb, sql`SELECT status, first_race_at FROM race_days WHERE id = ${Number(rl.race_day_id)}`,
  );
  const [ticket] = await queryRows<{ status: string }>(
    tdb, sql`SELECT status FROM tickets WHERE id = ${Number(rl.ticket_id)}`,
  );
  const [closeRow] = await queryRows<{ value: unknown }>(
    tdb, sql`SELECT value FROM settings WHERE key = 'sales_close_minutes'`,
  );
  const salesCloseMinutes = typeof closeRow?.value === 'number' && Number.isFinite(closeRow.value) ? closeRow.value : 60;
  const isOpen = Boolean(day && day.status === 'on_sale' && new Date(day.first_race_at).getTime() - salesCloseMinutes * 60_000 > now.getTime());
  const nextStatus = !day || day.status === 'cancelled' || !rl.seller_user_id || ticket?.status !== 'valid'
    ? 'cancelled_by_system'
    : isOpen ? 'listed' : 'expired';
  if (nextStatus === 'listed') {
    await tdb.execute(sql`UPDATE resale_listings SET status = 'listed'::resale_listing_status, held_by_order_id = NULL, hold_expires_at = NULL WHERE id = ${listingId}`);
  } else {
    await tdb.execute(sql`
      UPDATE resale_listings SET status = ${nextStatus}::resale_listing_status,
        held_by_order_id = NULL, hold_expires_at = NULL, resolved_at = ${now.toISOString()}::timestamptz
      WHERE id = ${listingId}
    `);
  }
}
