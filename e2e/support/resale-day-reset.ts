import type pg from 'pg';

/**
 * Frees every seat of the given race days for the next run. Orders, invoices and
 * closed listings stay, because the database never lets an invoice be deleted.
 */
export async function clearResaleDays(pool: pg.Pool, raceDayIds: readonly number[]): Promise<void> {
  const days = [[...raceDayIds]];
  await pool.query(
    `UPDATE resale_listings
     SET status = 'withdrawn', held_by_order_id = NULL, hold_expires_at = NULL, resolved_at = clock_timestamp()
     WHERE race_day_id = ANY($1::int[]) AND status IN ('listed', 'held')`,
    days,
  );
  await pool.query(
    `UPDATE ticket_transfers SET status = 'cancelled_by_system', resolved_at = clock_timestamp()
     WHERE status = 'pending' AND ticket_id IN (SELECT id FROM tickets WHERE race_day_id = ANY($1::int[]))`,
    days,
  );
  await pool.query(
    `UPDATE tickets SET status = 'cancelled', cancelled_at = clock_timestamp()
     WHERE race_day_id = ANY($1::int[]) AND status <> 'cancelled'`,
    days,
  );
  await pool.query(`DELETE FROM seat_claims WHERE race_day_id = ANY($1::int[])`, days);
  await pool.query(
    `UPDATE orders SET status = 'expired' WHERE race_day_id = ANY($1::int[]) AND status = 'pending'`,
    days,
  );
}
