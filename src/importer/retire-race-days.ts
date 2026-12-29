import { asc, eq, inArray } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceDays, venues } from '@/db/schema';
import { chunks } from './batch';
import { isRaceDayLocked } from './race-day-lock';
import type { ReconcileDayLockOptions } from './race-day-reconcile';

/**
 * Locks the days that are about to lose a race, so nobody can buy a ticket
 * between the check and the delete. Returns the slugs of the days that are over:
 * what was run on them is history and stays.
 */
export async function lockRetiringRaceDays(
  tx: Db,
  raceDayIds: readonly number[],
  opts: ReconcileDayLockOptions = {},
): Promise<Map<number, string>> {
  const overSlugById = new Map<number, string>();
  const ids = [...new Set(raceDayIds)].sort((a, b) => a - b);
  for (const batch of chunks(ids)) {
    const rows = await tx
      .select({
        id: raceDays.id,
        slug: raceDays.slug,
        status: raceDays.status,
        onDate: raceDays.onDate,
        venueSlug: venues.slug,
        timezone: venues.timezone,
      })
      .from(raceDays)
      .innerJoin(venues, eq(raceDays.venueId, venues.id))
      .where(inArray(raceDays.id, batch))
      .orderBy(asc(raceDays.id))
      .for('update', { of: raceDays });
    for (const day of rows) {
      const over = isRaceDayLocked({
        onDate: day.onDate,
        status: day.status,
        oldTimezone: opts.oldTimezoneBySlug?.get(day.venueSlug) ?? day.timezone,
        newTimezone: day.timezone,
        nowIso: opts.nowIso,
      });
      if (over) overSlugById.set(day.id, day.slug);
    }
  }
  return overSlugById;
}
