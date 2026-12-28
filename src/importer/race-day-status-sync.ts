import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';

/**
 * The season writer only revisits days whose races changed in this run, so days
 * stored under an older rule would keep a stale status. Same rule as
 * `resolveRaceDayDateStatus`, applied to every day that has races.
 */
export async function syncRaceDayDateStatuses(tx: Db): Promise<void> {
  await tx.execute(sql`
    UPDATE race_days d
    SET date_status = expected.date_status
    FROM (
      SELECT
        race_day_id,
        CASE WHEN bool_or(date_status = 'confirmed') THEN 'confirmed' ELSE 'tentative' END::date_status AS date_status
      FROM races
      GROUP BY race_day_id
    ) expected
    WHERE expected.race_day_id = d.id
      AND d.date_status IS DISTINCT FROM expected.date_status
  `);
}
