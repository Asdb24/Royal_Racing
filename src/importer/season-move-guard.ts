import { inArray, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { raceDays } from '@/db/schema';
import { chunks } from './batch';
import type { ImporterIssue } from './errors';

export interface MovedRaceDayRef {
  raceDayId: number;
  raceSlug: string;
  file: string;
  line: number;
  /** The day the race leaves is finished or already past. */
  dayIsOver: boolean;
}

interface LeftRaceDay {
  slug: string;
  finished: boolean;
  sold: boolean;
}

/**
 * The race days that lose a race, and whether somebody has paid for, is paying
 * for, or holds a seat on them. A run that writes locks the rows first, so no
 * sale can slip in before the write.
 */
async function loadLeftRaceDays(db: Db, dayIds: readonly number[], lock: boolean): Promise<Map<number, LeftRaceDay>> {
  const days = new Map<number, LeftRaceDay>();
  for (const batch of chunks(dayIds)) {
    if (lock) {
      await db.select({ id: raceDays.id }).from(raceDays).where(inArray(raceDays.id, batch)).orderBy(raceDays.id).for('update');
    }
    const ids = sql.join(batch.map((id) => sql`${id}::int`), sql`, `);
    const rows = await queryRows<{ id: number } & LeftRaceDay>(
      db,
      sql`
        SELECT rd.id, rd.slug, rd.status = 'finished' AS finished, (
          EXISTS (SELECT 1 FROM tickets t WHERE t.race_day_id = rd.id AND t.status IN ('valid', 'used'))
          OR EXISTS (SELECT 1 FROM orders o WHERE o.race_day_id = rd.id AND o.status IN ('pending', 'paid', 'partially_refunded'))
          OR EXISTS (SELECT 1 FROM orders o JOIN payments p ON p.order_id = o.id WHERE o.race_day_id = rd.id AND o.status = 'expired' AND p.status = 'open')
          OR EXISTS (SELECT 1 FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE oi.race_day_id = rd.id AND (o.status IN ('pending', 'paid', 'partially_refunded') OR (o.status = 'expired' AND EXISTS (SELECT 1 FROM payments p WHERE p.order_id = o.id AND p.status = 'open'))))
          OR EXISTS (SELECT 1 FROM seat_claims sc WHERE sc.race_day_id = rd.id AND (sc.state = 'sold' OR sc.expires_at > clock_timestamp()))
        ) AS sold
        FROM race_days rd WHERE rd.id IN (${ids})
      `,
    );
    for (const row of rows) days.set(Number(row.id), row);
  }
  return days;
}

/**
 * A race that was run stays on its day. A race on a cancelled day may be held
 * again on another date; the cancelled day itself stays. A race on a day with sales stays too:
 * moving the last one would cancel the day and refund everybody, and moving
 * another one changes what they paid to see.
 */
export async function validateMovedRaceDays(
  db: Db,
  moved: readonly MovedRaceDayRef[],
  opts: { lock?: boolean } = {},
): Promise<ImporterIssue[]> {
  if (moved.length === 0) return [];
  const dayIds = [...new Set(moved.map((m) => m.raceDayId))].sort((a, b) => a - b);
  const days = await loadLeftRaceDays(db, dayIds, opts.lock === true);
  return moved.flatMap((m): ImporterIssue[] => {
    const day = days.get(m.raceDayId);
    if (!day) return [];
    const where = { file: m.file, line: m.line, raceSlug: m.raceSlug, daySlug: day.slug };
    if (m.dayIsOver || day.finished) return [{ code: 'RACE_DAY_OVER', ...where }];
    return day.sold ? [{ code: 'RACE_DAY_HAS_ORDERS', ...where }] : [];
  });
}
