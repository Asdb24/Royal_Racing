import { inArray, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { raceDays } from '@/db/schema';
import { chunks } from './batch';

export interface MovedRaceDayRef {
  raceDayId: number;
  raceSlug: string;
  file: string;
  line: number;
}

/**
 * Race days that somebody has paid for, is paying for, or holds a seat on. The
 * rows are locked first, so no sale can slip in between this check and the write.
 */
async function findSoldRaceDaySlugs(db: Db, dayIds: readonly number[]): Promise<Map<number, string>> {
  const sold = new Map<number, string>();
  for (const batch of chunks(dayIds)) {
    await db.select({ id: raceDays.id }).from(raceDays).where(inArray(raceDays.id, batch)).orderBy(raceDays.id).for('update');
    const ids = sql.join(batch.map((id) => sql`${id}::int`), sql`, `);
    const rows = await queryRows<{ id: number; slug: string }>(
      db,
      sql`
        SELECT rd.id, rd.slug FROM race_days rd
        WHERE rd.id IN (${ids}) AND (
          EXISTS (SELECT 1 FROM tickets t WHERE t.race_day_id = rd.id AND t.status IN ('valid', 'used'))
          OR EXISTS (SELECT 1 FROM orders o WHERE o.race_day_id = rd.id AND o.status IN ('pending', 'paid', 'partially_refunded'))
          OR EXISTS (SELECT 1 FROM seat_claims sc WHERE sc.race_day_id = rd.id AND (sc.state = 'sold' OR sc.expires_at > clock_timestamp()))
        )
      `,
    );
    for (const row of rows) sold.set(Number(row.id), row.slug);
  }
  return sold;
}

/**
 * A race on a day with sales stays where it is. Moving the last one would cancel
 * the day and refund everybody, and moving another one changes what they paid to see.
 */
export async function validateMovedRaceDays(db: Db, moved: readonly MovedRaceDayRef[]): Promise<string[]> {
  if (moved.length === 0) return [];
  const dayIds = [...new Set(moved.map((m) => m.raceDayId))].sort((a, b) => a - b);
  const sold = await findSoldRaceDaySlugs(db, dayIds);
  return moved.flatMap((m) => {
    const daySlug = sold.get(m.raceDayId);
    return daySlug === undefined
      ? []
      : [`${m.file} dòng ${m.line}: không thể đổi ngày hoặc trường đua của giải "${m.raceSlug}" vì ngày đua ${daySlug} đã có vé, đơn hàng hoặc ghế đang giữ; hãy hủy ngày đua trong trang quản trị trước`];
  });
}
