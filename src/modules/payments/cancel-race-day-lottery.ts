import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';

/**
 * Cancels an active lottery and any submitted/won entries for a cancelled race day.
 * Caller holds race_days (1) FOR UPDATE.
 * If preLockedLottery is passed, caller already holds lotteries (3) FOR UPDATE and verified actor (5).
 */
export async function cancelActiveLotteryForRaceDayTx(
  tdb: Db,
  raceDayId: number,
  preLockedLottery?: { id: number; status: string } | null,
): Promise<boolean> {
  const lottery =
    preLockedLottery !== undefined
      ? preLockedLottery
      : (
          await queryRows<{ id: number; status: string }>(
            tdb,
            sql`SELECT id, status FROM lotteries WHERE race_day_id = ${raceDayId} FOR UPDATE`,
          )
        )[0] ?? null;
  if (!lottery) return false;

  const entryRows = await queryRows<{ id: number }>(
    tdb,
    sql`
      SELECT id
      FROM lottery_entries
      WHERE lottery_id = ${Number(lottery.id)}
        AND status IN ('submitted', 'won')
      ORDER BY id
      FOR UPDATE
    `,
  );
  const isActive =
    lottery.status === 'scheduled' ||
    lottery.status === 'open' ||
    lottery.status === 'claim_window';
  if (!isActive && entryRows.length === 0) return false;

  const now = new Date(
    (await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`))[0]!.now,
  );
  if (isActive) {
    await tdb.execute(
      sql`UPDATE lotteries SET status = 'cancelled'::lottery_status WHERE id = ${Number(lottery.id)}`,
    );
  }
  if (entryRows.length > 0) {
    const idList = sql.join(entryRows.map((e) => sql`${Number(e.id)}::int`), sql`, `);
    await tdb.execute(
      sql`
        UPDATE lottery_entries
        SET status = 'cancelled'::lottery_entry_status, resolved_at = ${now.toISOString()}::timestamptz
        WHERE id IN (${idList})
      `,
    );
  }
  return true;
}
