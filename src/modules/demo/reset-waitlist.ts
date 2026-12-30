import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';

interface StandPair {
  race_day_id: number;
  stand_id: number;
}

/** An entry points at the order that claimed its offer, so the link goes before the order is deleted. */
export async function unlinkWaitlistOrders(tdb: Db, orderIds: readonly number[]): Promise<void> {
  await tdb.execute(sql`
    UPDATE waitlist_entries
    SET
      status = CASE WHEN status = 'claimed' THEN 'cancelled'::waitlist_status ELSE status END,
      order_id = NULL,
      resolved_at = CASE WHEN status = 'claimed' THEN COALESCE(resolved_at, clock_timestamp()) ELSE resolved_at END
    WHERE order_id = ANY(${sql.param([...orderIds])}::int[])
  `);
}

async function lockStandQueue(tdb: Db, pair: StandPair) {
  // Shared lock order: race_days -> race_day_stands -> users -> seats -> seat_claims -> waitlist_entries
  await tdb.execute(sql`SELECT id FROM race_days WHERE id = ${pair.race_day_id} FOR SHARE`);
  await tdb.execute(sql`
    SELECT id FROM race_day_stands
    WHERE race_day_id = ${pair.race_day_id} AND stand_id = ${pair.stand_id} FOR UPDATE
  `);
  // An entry that still has an order is at somebody's checkout and stays.
  const removable = sql`
    is_demo = true AND order_id IS NULL
    AND race_day_id = ${pair.race_day_id} AND stand_id = ${pair.stand_id}
  `;
  await tdb.execute(sql`
    SELECT id FROM users WHERE id IN (SELECT user_id FROM waitlist_entries WHERE ${removable})
    ORDER BY id ASC FOR UPDATE
  `);
  await tdb.execute(sql`
    SELECT id FROM seats
    WHERE id IN (
      SELECT seat_id FROM seat_claims
      WHERE waitlist_entry_id IN (SELECT id FROM waitlist_entries WHERE ${removable})
    )
    ORDER BY id ASC FOR NO KEY UPDATE
  `);
  await tdb.execute(sql`
    SELECT race_day_id, seat_id FROM seat_claims
    WHERE waitlist_entry_id IN (SELECT id FROM waitlist_entries WHERE ${removable})
    ORDER BY race_day_id ASC, seat_id ASC FOR UPDATE
  `);
  const rows = await queryRows<{ id: number }>(
    tdb,
    sql`SELECT id FROM waitlist_entries WHERE ${removable} ORDER BY id ASC FOR UPDATE`,
  );
  return rows.map((r) => Number(r.id));
}

async function deleteDemoStandQueue(tdb: Db, pair: StandPair): Promise<number> {
  const ids = await lockStandQueue(tdb, pair);
  if (ids.length === 0) return 0;
  const entries = sql`${sql.param(ids)}::int[]`;
  await tdb.execute(sql`DELETE FROM seat_claims WHERE waitlist_entry_id = ANY(${entries})`);
  await tdb.execute(sql`
    DELETE FROM outbox
    WHERE kind IN ('waitlist_offer_mail', 'waitlist_skipped_mail', 'waitlist_cancelled_mail')
      AND payload->>'entryId' = ANY(${sql.param(ids.map(String))}::text[])
  `);
  await tdb.execute(sql`DELETE FROM waitlist_entries WHERE id = ANY(${entries})`);
  return ids.length;
}

/** Runs after the demo orders are gone. Seats it frees reach real people through the next jobs run. */
export async function deleteDemoWaitlistBatched(
  db: Db,
  onBatch?: () => Promise<boolean>,
): Promise<{ deletedEntries: number; leaseLost: boolean }> {
  let deletedEntries = 0;
  const pairs = await queryRows<StandPair>(
    db,
    sql`
      SELECT DISTINCT race_day_id, stand_id FROM waitlist_entries
      WHERE is_demo = true AND order_id IS NULL
      ORDER BY race_day_id ASC, stand_id ASC
    `,
  );
  for (const pair of pairs) {
    if (onBatch && !(await onBatch())) return { deletedEntries, leaseLost: true };
    deletedEntries += await db.transaction((tx) => deleteDemoStandQueue(tx as unknown as Db, pair));
  }
  await db.execute(sql`DELETE FROM outbox WHERE kind = 'advance_waitlist' AND payload->>'isDemo' = 'true'`);
  return { deletedEntries, leaseLost: false };
}
