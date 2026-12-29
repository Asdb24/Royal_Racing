import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import type { VenueRecord } from './venues';

export interface TimezoneChange {
  oldTimezone: string;
  newTimezone: string;
}

/**
 * Recomputes UTC timestamps (`race_days.first_race_at` and `races.starts_at`)
 * for all upcoming non-finished race days of venues whose timezone changed,
 * preserving each race's local wall-clock time across every season in the DB.
 */
export async function recalculateVenueTimezones(
  tx: Db,
  changedTimezones: ReadonlyMap<string, TimezoneChange>,
  venueBySlug: ReadonlyMap<string, VenueRecord>,
  nowIso: string,
): Promise<void> {
  if (changedTimezones.size === 0) return;

  for (const [slug, change] of changedTimezones) {
    const venue = venueBySlug.get(slug);
    if (!venue) continue;

    await tx.execute(sql`
      UPDATE race_days
      SET first_race_at = (first_race_at AT TIME ZONE ${change.oldTimezone}) AT TIME ZONE ${change.newTimezone}
      WHERE venue_id = ${venue.id}::int
        AND status <> 'finished'
        AND first_race_at > ${nowIso}::timestamptz
        AND on_date >= (${nowIso}::timestamptz AT TIME ZONE ${change.newTimezone})::date
    `);

    await tx.execute(sql`
      UPDATE races
      SET starts_at = (races.starts_at AT TIME ZONE ${change.oldTimezone}) AT TIME ZONE ${change.newTimezone}
      FROM race_days
      WHERE races.race_day_id = race_days.id
        AND race_days.venue_id = ${venue.id}::int
        AND race_days.status <> 'finished'
        AND race_days.first_race_at > ${nowIso}::timestamptz
        AND race_days.on_date >= (${nowIso}::timestamptz AT TIME ZONE ${change.newTimezone})::date
        AND races.starts_at IS NOT NULL
    `);
  }
}
