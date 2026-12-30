import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { enqueueRaceAlertFanout } from '@/modules/alerts';
import { truncatePendingHoldsForRaceDays } from '@/modules/booking';
import { raceDayLockCutoffDate } from './race-day-lock';
import type { VenueRecord } from './venues';

export interface TimezoneChange {
  oldTimezone: string;
  newTimezone: string;
}

async function enqueueTimezoneAlertsAndTruncate(
  tx: Db,
  locked: ReadonlyArray<{ id: number; old_first_race_at: Date | string }>,
  updated: ReadonlyArray<{ id: number; new_first_race_at: Date | string; version: number }>,
): Promise<void> {
  const oldById = new Map(locked.map((r) => [Number(r.id), new Date(r.old_first_race_at)]));
  const shortenedIds: number[] = [];
  for (const row of updated) {
    const id = Number(row.id);
    const oldAt = oldById.get(id);
    const newAt = new Date(row.new_first_race_at);
    if (!oldAt || oldAt.getTime() === newAt.getTime()) continue;
    if (newAt.getTime() < oldAt.getTime()) shortenedIds.push(id);
    await enqueueRaceAlertFanout(tx, {
      event: 'time_changed',
      raceDayId: id,
      version: Number(row.version),
      changes: { oldFirstRaceAt: oldAt.toISOString(), newFirstRaceAt: newAt.toISOString() },
    });
  }
  if (shortenedIds.length > 0) await truncatePendingHoldsForRaceDays(tx, shortenedIds);
}

/**
 * Recomputes UTC timestamps (`race_days.first_race_at` and `races.starts_at`)
 * for all upcoming non-finished, non-cancelled race days of venues whose timezone changed,
 * locking all target race days in one ascending `id ASC` pass.
 */
export async function recalculateVenueTimezones(
  tx: Db,
  changedTimezones: ReadonlyMap<string, TimezoneChange>,
  venueBySlug: ReadonlyMap<string, VenueRecord>,
  nowIso: string,
): Promise<void> {
  if (changedTimezones.size === 0) return;
  const entries = [...changedTimezones].flatMap(([slug, change]) => {
    const venue = venueBySlug.get(slug);
    return venue ? [{ venueId: venue.id, oldTz: change.oldTimezone, newTz: change.newTimezone, cutoff: raceDayLockCutoffDate(change.oldTimezone, change.newTimezone, nowIso) }] : [];
  });
  if (entries.length === 0) return;

  const tzValues = sql.join(entries.map((e) => sql`(${e.venueId}::int, ${e.oldTz}::text, ${e.newTz}::text, ${e.cutoff}::date)`), sql`, `);
  const locked = await queryRows<{ id: number; old_first_race_at: Date | string }>(
    tx,
    sql`
      SELECT d.id, d.first_race_at AS old_first_race_at
      FROM race_days d JOIN (VALUES ${tzValues}) AS tz(venue_id, old_tz, new_tz, cutoff) ON tz.venue_id = d.venue_id
      WHERE d.status NOT IN ('finished', 'cancelled') AND d.on_date >= tz.cutoff
      ORDER BY d.id ASC FOR UPDATE OF d
    `,
  );
  if (locked.length === 0) return;

  const updated = await queryRows<{ id: number; new_first_race_at: Date | string; version: number }>(
    tx,
    sql`
      UPDATE race_days d
      SET first_race_at = (d.first_race_at AT TIME ZONE tz.old_tz) AT TIME ZONE tz.new_tz, version = d.version + 1
      FROM (VALUES ${tzValues}) AS tz(venue_id, old_tz, new_tz, cutoff)
      WHERE d.venue_id = tz.venue_id AND d.status NOT IN ('finished', 'cancelled') AND d.on_date >= tz.cutoff
      RETURNING d.id, d.first_race_at AS new_first_race_at, d.version
    `,
  );
  await tx.execute(sql`
    UPDATE races r SET starts_at = (r.starts_at AT TIME ZONE tz.old_tz) AT TIME ZONE tz.new_tz
    FROM race_days d JOIN (VALUES ${tzValues}) AS tz(venue_id, old_tz, new_tz, cutoff) ON tz.venue_id = d.venue_id
    WHERE r.race_day_id = d.id AND d.status NOT IN ('finished', 'cancelled') AND d.on_date >= tz.cutoff AND r.starts_at IS NOT NULL
  `);
  await enqueueTimezoneAlertsAndTruncate(tx, locked, updated);
}
