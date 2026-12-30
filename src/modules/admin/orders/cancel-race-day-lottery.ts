import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';

export async function cancelActiveLotteryInCancelTx(
  tdb: Db,
  lottery: { id: number; status: string } | undefined,
): Promise<boolean> {
  if (!lottery) return false;
  const isActive =
    lottery.status === 'scheduled' ||
    lottery.status === 'open' ||
    lottery.status === 'claim_window';
  if (!isActive) return false;
  const entryRows = await queryRows<{ id: number }>(
    tdb,
    sql`
      SELECT id FROM lottery_entries
      WHERE lottery_id = ${Number(lottery.id)} AND status IN ('submitted', 'won')
      ORDER BY id FOR UPDATE
    `,
  );
  const now = new Date((await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`))[0]!.now);
  await tdb.execute(
    sql`UPDATE lotteries SET status = 'cancelled'::lottery_status WHERE id = ${Number(lottery.id)}`,
  );
  if (entryRows.length > 0) {
    const idList = sql.join(entryRows.map((e) => sql`${Number(e.id)}::int`), sql`, `);
    await tdb.execute(
      sql`UPDATE lottery_entries SET status = 'cancelled'::lottery_entry_status, resolved_at = ${now.toISOString()}::timestamptz WHERE id IN (${idList})`,
    );
  }
  return true;
}
