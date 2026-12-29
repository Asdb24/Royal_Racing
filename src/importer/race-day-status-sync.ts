import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';

/**
 * The season writer only revisits days whose races changed in this run, so days
 * stored under an older rule would keep a stale status. Same rule as
 * `resolveRaceDayDateStatus`, applied to every day of the imported seasons.
 * Other seasons are left alone: an admin import has not locked their days.
 */
export async function syncRaceDayDateStatuses(tx: Db, seasons: readonly number[]): Promise<void> {
  await tx.execute(sql`
    UPDATE race_days d
    SET date_status = expected.date_status
    FROM (
      SELECT
        race_day_id,
        CASE WHEN bool_or(date_status = 'confirmed') THEN 'confirmed' ELSE 'tentative' END::date_status AS date_status
      FROM races
      WHERE race_day_id IN (SELECT race_day_id FROM races WHERE season = ANY(${sql.param(seasons)}::int[]))
      GROUP BY race_day_id
    ) expected
    WHERE expected.race_day_id = d.id
      AND d.date_status IS DISTINCT FROM expected.date_status
  `);
}
