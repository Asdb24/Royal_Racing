import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { enqueueRaceAlertFanout } from '@/modules/alerts';

/**
 * The season writer only revisits days whose races changed in this run, so days
 * stored under an older rule would keep a stale status. Same rule as
 * `resolveRaceDayDateStatus`, applied to every day of the imported seasons.
 * Other seasons are left alone: an admin import has not locked their days.
 * A day whose schedule an admin set keeps it. An import that may replace such
 * edits has already done so for the days in its file. Races that the same run
 * is about to remove do not count.
 */
interface MismatchedDayRow {
  id: number;
  status: string;
  old_date_status: 'confirmed' | 'tentative';
  date_status: 'confirmed' | 'tentative';
  version: number;
}

async function findMismatchedRaceDays(
  tx: Db,
  seasons: readonly number[],
  retiringRaceIds: readonly number[],
): Promise<MismatchedDayRow[]> {
  return queryRows<MismatchedDayRow>(
    tx,
    sql`
      SELECT d.id, d.status, d.date_status AS old_date_status, expected.date_status, d.version
      FROM race_days d
      JOIN (
        SELECT
          race_day_id,
          CASE WHEN bool_or(date_status = 'confirmed') THEN 'confirmed' ELSE 'tentative' END::date_status AS date_status
        FROM races
        WHERE race_day_id IN (SELECT race_day_id FROM races WHERE season = ANY(${sql.param([...seasons])}::int[]))
          AND id <> ALL(${sql.param([...retiringRaceIds])}::int[])
        GROUP BY race_day_id
      ) expected ON expected.race_day_id = d.id
      WHERE d.date_status IS DISTINCT FROM expected.date_status
        AND d.status <> 'cancelled'
        AND d.edited_by_admin_at IS NULL
      ORDER BY d.id ASC
      FOR UPDATE OF d
    `,
  );
}

export async function syncRaceDayDateStatuses(
  tx: Db,
  seasons: readonly number[],
  retiringRaceIds: readonly number[] = [],
): Promise<void> {
  if (seasons.length === 0) return;
  const mismatched = await findMismatchedRaceDays(tx, seasons, retiringRaceIds);
  if (mismatched.length === 0) return;

  const ids = mismatched.map((r) => Number(r.id));
  const statuses = mismatched.map((r) => r.date_status);
  const updated = await queryRows<{ id: number; version: number }>(
    tx,
    sql`
      UPDATE race_days d
      SET date_status = u.date_status::date_status,
          version = CASE
            WHEN d.status NOT IN ('finished', 'cancelled')
              AND d.date_status = 'tentative'
              AND u.date_status = 'confirmed'
            THEN d.version + 1
            ELSE d.version
          END
      FROM unnest(${sql.param(ids)}::int[], ${sql.param(statuses)}::text[]) AS u(id, date_status)
      WHERE d.id = u.id
      RETURNING d.id, d.version
    `,
  );
  const newVersionById = new Map(updated.map((u) => [Number(u.id), Number(u.version)]));
  for (const row of mismatched) {
    if (row.status === 'finished' || row.status === 'cancelled') continue;
    if (row.old_date_status === 'tentative' && row.date_status === 'confirmed') {
      await enqueueRaceAlertFanout(tx, {
        event: 'date_confirmed',
        raceDayId: Number(row.id),
        version: newVersionById.get(Number(row.id)) ?? Number(row.version) + 1,
        changes: { oldDateStatus: 'tentative', newDateStatus: 'confirmed' },
      });
    }
  }
}
