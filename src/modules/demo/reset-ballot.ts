import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { PROTECTED_LOTTERIES } from './reset-protected';

function intArray(ids: readonly number[]) {
  return sql`${sql.param([...ids])}::int[]`;
}

function textArray(ids: readonly number[]) {
  return sql`${sql.param(ids.map(String))}::text[]`;
}

/** An order and its ballot entry point at each other, so both links go before the order is deleted. */
export async function unlinkBallotOrders(tdb: Db, orderIds: readonly number[]): Promise<void> {
  const orders = intArray(orderIds);
  await tdb.execute(sql`
    UPDATE lottery_entries
    SET
      status = CASE WHEN status = 'claimed' THEN 'cancelled'::lottery_entry_status ELSE status END,
      order_id = NULL,
      resolved_at = CASE WHEN status = 'claimed' THEN COALESCE(resolved_at, clock_timestamp()) ELSE resolved_at END
    WHERE order_id = ANY(${orders})
  `);
  await tdb.execute(
    sql`UPDATE orders SET lottery_entry_id = NULL WHERE id = ANY(${orders}) AND lottery_entry_id IS NOT NULL`,
  );
}

async function lockUnprotectedLottery(tdb: Db, lotteryId: number): Promise<{ isDemo: boolean } | null> {
  // Shared lock order: race_days -> lotteries
  await tdb.execute(sql`
    SELECT id FROM race_days WHERE id = (SELECT race_day_id FROM lotteries WHERE id = ${lotteryId}) FOR SHARE
  `);
  const [locked] = await queryRows<{ is_demo: boolean }>(
    tdb,
    sql`SELECT is_demo FROM lotteries WHERE id = ${lotteryId} FOR UPDATE`,
  );
  if (!locked) return null;
  // Asked again under the lock: a winner may have started to pay in the meantime.
  const [active] = await queryRows<{ busy: boolean }>(
    tdb,
    sql`SELECT ${lotteryId}::int IN (${PROTECTED_LOTTERIES}) AS busy`,
  );
  return active?.busy ? null : { isDemo: locked.is_demo };
}

async function deleteEntries(tdb: Db, entryIds: readonly number[]): Promise<void> {
  if (entryIds.length === 0) return;
  const entries = intArray(entryIds);
  await tdb.execute(sql`SELECT id FROM orders WHERE lottery_entry_id = ANY(${entries}) ORDER BY id ASC FOR UPDATE`);
  await tdb.execute(sql`SELECT id FROM lottery_entries WHERE id = ANY(${entries}) ORDER BY id ASC FOR UPDATE`);
  await tdb.execute(sql`
    DELETE FROM outbox
    WHERE kind IN ('ballot_won_mail', 'ballot_lost_mail', 'ballot_expired_mail')
      AND payload->>'entryId' = ANY(${textArray(entryIds)})
  `);
  await tdb.execute(
    sql`UPDATE orders SET lottery_entry_id = NULL WHERE lottery_entry_id = ANY(${entries}) AND is_demo = true`,
  );
  await tdb.execute(sql`DELETE FROM lottery_entries WHERE id = ANY(${entries})`);
}

async function deleteDemoPartOfLottery(tdb: Db, lotteryId: number): Promise<{ entries: number; lotteries: number }> {
  const lottery = await lockUnprotectedLottery(tdb, lotteryId);
  if (!lottery) return { entries: 0, lotteries: 0 };
  const rows = await queryRows<{ id: number }>(
    tdb,
    sql`
      SELECT id FROM lottery_entries
      WHERE lottery_id = ${lotteryId} AND (is_demo = true OR ${lottery.isDemo}::boolean)
      ORDER BY id ASC
    `,
  );
  await deleteEntries(tdb, rows.map((r) => Number(r.id)));
  if (!lottery.isDemo) return { entries: rows.length, lotteries: 0 };
  await tdb.execute(sql`DELETE FROM outbox WHERE payload->>'lotteryId' = ${String(lotteryId)}`);
  await tdb.execute(sql`DELETE FROM lotteries WHERE id = ${lotteryId}`);
  return { entries: rows.length, lotteries: 1 };
}

export async function deleteDemoBallotsBatched(
  db: Db,
  onBatch?: () => Promise<boolean>,
): Promise<{ deletedEntries: number; deletedLotteries: number; leaseLost: boolean }> {
  const total = { deletedEntries: 0, deletedLotteries: 0 };
  const candidates = await queryRows<{ id: number }>(
    db,
    sql`
      SELECT l.id FROM lotteries l
      WHERE l.is_demo = true
        OR EXISTS (SELECT 1 FROM lottery_entries le WHERE le.lottery_id = l.id AND le.is_demo = true)
      ORDER BY l.id ASC
    `,
  );
  for (const { id } of candidates) {
    if (onBatch && !(await onBatch())) return { ...total, leaseLost: true };
    const deleted = await db.transaction((tx) => deleteDemoPartOfLottery(tx as unknown as Db, Number(id)));
    total.deletedEntries += deleted.entries;
    total.deletedLotteries += deleted.lotteries;
  }
  return { ...total, leaseLost: false };
}
