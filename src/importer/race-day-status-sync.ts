import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';

/**
 * The season writer only revisits days whose races changed in this run, so days
 * stored under an older rule would keep a stale status. Same rule as
 * `resolveRaceDayDateStatus`, applied to every day of the imported seasons.
 * Other seasons are left alone: an admin import has not locked their days.
 */
export async function syncRaceDayDateStatuses(tx: Db, seasons: readonly number[]): Promise<void> {
  if (seasons.length === 0) return;
  const mismatched = await queryRows<{ id: number; date_status: 'confirmed' | 'tentative' }>(
    tx,
    sql`
      SELECT d.id, expected.date_status
      FROM race_days d
      JOIN (
        SELECT
          race_day_id,
          CASE WHEN bool_or(date_status = 'confirmed') THEN 'confirmed' ELSE 'tentative' END::date_status AS date_status
        FROM races
        WHERE race_day_id IN (SELECT race_day_id FROM races WHERE season = ANY(${sql.param([...seasons])}::int[]))
        GROUP BY race_day_id
      ) expected ON expected.race_day_id = d.id
      WHERE d.date_status IS DISTINCT FROM expected.date_status
      ORDER BY d.id ASC
      FOR UPDATE OF d
    `,
  );
  if (mismatched.length === 0) return;

  const ids = mismatched.map((r) => Number(r.id));
  const statuses = mismatched.map((r) => r.date_status);
  await tx.execute(sql`
    UPDATE race_days d
    SET date_status = u.date_status::date_status
    FROM unnest(${sql.param(ids)}::int[], ${sql.param(statuses)}::text[]) AS u(id, date_status)
    WHERE d.id = u.id
  `);
}
