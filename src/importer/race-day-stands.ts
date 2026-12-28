import type { Db } from '@/db/client';
import { raceDayStands } from '@/db/schema';
import { chunks } from './batch';
import type { DEFAULT_STANDS, StandRecord, VenueRecord } from './venues';

const DEMO_PRICES: Record<
  'US' | 'JP',
  { currency: 'USD' | 'JPY'; prices: Record<(typeof DEFAULT_STANDS)[number]['code'], number> }
> = {
  US: {
    currency: 'USD',
    prices: { bend: 4500, main: 12000, finish: 28000, standing: 2500 },
  },
  JP: {
    currency: 'JPY',
    prices: { bend: 4000, main: 12000, finish: 30000, standing: 2000 },
  },
};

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
    const pricing = DEMO_PRICES[venue.country];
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
