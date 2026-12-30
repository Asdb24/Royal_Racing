import type { Db } from '@/db/client';
import { raceDayStands } from '@/db/schema';
import { DEFAULT_STAND_PRICES } from '@/lib/baseline-defaults';
import { chunks } from './batch';
import type { StandRecord, VenueRecord } from './venues';

export async function seedRaceDayStands(
  tx: Db,
  dayKeys: ReadonlySet<string>,
  venueBySlug: ReadonlyMap<string, VenueRecord>,
  raceDayIdByKey: ReadonlyMap<string, number>,
  standsByVenueId: ReadonlyMap<number, readonly StandRecord[]>,
): Promise<void> {
  if (dayKeys.size === 0) return;

  const values: Array<{
    raceDayId: number;
    standId: number;
    venueId: number;
    priceMinor: number;
    currency: 'USD' | 'JPY';
  }> = [];

  for (const key of dayKeys) {
    const sep = key.indexOf('|');
    const venueSlug = key.slice(0, sep);
    const venue = venueBySlug.get(venueSlug)!;
    const dayId = raceDayIdByKey.get(key)!;
    const venueStands = standsByVenueId.get(venue.id) ?? [];
    const pricing = DEFAULT_STAND_PRICES[venue.country];
    for (const stand of venueStands) {
      values.push({
        raceDayId: dayId,
        standId: stand.id,
        venueId: venue.id,
        priceMinor: pricing.prices[stand.code],
        currency: pricing.currency,
      });
    }
  }

  for (const batch of chunks(values)) {
    await tx.insert(raceDayStands).values(batch).onConflictDoNothing();
  }
}
