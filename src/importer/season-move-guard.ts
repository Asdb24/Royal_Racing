import { inArray, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { raceDays } from '@/db/schema';
import { chunks } from './batch';
import type { ImporterIssue } from './errors';

export interface MovedRaceDayRef {
  raceDayId: number;
  venueSlug: string;
  onDate: string;
  raceSlug: string;
  file: string;
  line: number;
}

/**
 * Blocks moving a race to a different venue or date if its current race day
 * already has pending/paid/partially_refunded orders, active tickets, or active seat holds.
 * When `lock` is true, locks affected `race_days` rows first (canonical lock order).
 */
async function findBlockedMoveIds(db: Db, dayIds: readonly number[]): Promise<Set<number>> {
  const blockedIds = new Set<number>();
  for (const batch of chunks(dayIds)) {
    const idList = sql.join(batch.map((id) => sql`${id}::int`), sql`, `);
    const rows = await queryRows<{ race_day_id: number }>(
      db,
      sql`
        SELECT DISTINCT rd.id AS race_day_id FROM race_days rd
        WHERE rd.id IN (${idList}) AND (
          EXISTS (SELECT 1 FROM tickets t WHERE t.race_day_id = rd.id AND t.status IN ('valid', 'used'))
          OR (rd.date_status = 'confirmed' AND (
            EXISTS (SELECT 1 FROM orders o WHERE o.race_day_id = rd.id AND o.status IN ('pending', 'paid', 'partially_refunded'))
            OR EXISTS (SELECT 1 FROM seat_claims sc WHERE sc.race_day_id = rd.id AND (sc.state = 'sold' OR sc.expires_at > clock_timestamp()))
          ))
        )
      `,
    );
    for (const r of rows) blockedIds.add(Number(r.race_day_id));
  }
  return blockedIds;
}

export async function validateMovedRaceDays(
  db: Db,
  moved: readonly MovedRaceDayRef[],
  opts: { lock?: boolean } = {},
): Promise<ImporterIssue[]> {
  if (moved.length === 0) return [];
  const dayIds = [...new Set(moved.map((m) => m.raceDayId))].sort((a, b) => a - b);
  if (opts.lock) {
    for (const batch of chunks(dayIds)) {
      await db.execute(sql`SELECT id FROM race_days WHERE id IN (${sql.join(batch.map((id) => sql`${id}::int`), sql`, `)}) ORDER BY id FOR UPDATE`);
    }
  }
  const dayMetaRows = await db.select({ id: raceDays.id, slug: raceDays.slug }).from(raceDays).where(inArray(raceDays.id, dayIds));
  const slugById = new Map(dayMetaRows.map((d) => [d.id, d.slug]));
  const blockedIds = await findBlockedMoveIds(db, dayIds);
  const issues: ImporterIssue[] = [];
  for (const m of moved) {
    if (blockedIds.has(m.raceDayId)) {
      const daySlug = slugById.get(m.raceDayId) ?? `${m.venueSlug}-${m.onDate}`;
      issues.push({
        code: 'RACE_DAY_HAS_ORDERS',
        file: m.file,
        line: m.line,
        raceSlug: m.raceSlug,
        daySlug,
      });
    }
  }
  return issues;
}
