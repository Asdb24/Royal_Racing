import { and, eq, inArray, notInArray, sql, type SQL } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceDays, raceSeries, races, venues } from '@/db/schema';
import type { Country } from '@/modules/race-days';
import { rankBiggestRaceDays, type BiggestRaceDayItem } from './season-highlights-rank';
import { queryDayMinPrices } from './season-queries';

function pickLowestPrice(
  slugs: readonly string[],
  prices: Record<string, { priceMinor: number; currency: 'USD' | 'JPY' }>,
) {
  let best: { priceMinor: number; currency: 'USD' | 'JPY' } | null = null;
  for (const slug of slugs) {
    const p = prices[slug];
    if (!p) continue;
    if (!best || p.priceMinor < best.priceMinor) {
      best = p;
    }
  }
  return best;
}

export async function queryBiggestRaceDays(
  database: Db,
  season: number,
  opts?: { country?: Country; now?: Date; limit?: number },
): Promise<BiggestRaceDayItem[]> {
  const nowIso = (opts?.now ?? new Date()).toISOString();
  const conditions: SQL[] = [
    eq(races.season, season),
    inArray(venues.status, ['active', 'seasonal']),
    notInArray(raceDays.status, ['draft', 'cancelled', 'closed', 'finished']),
    sql`${raceDays.onDate} >= (${nowIso}::timestamptz AT TIME ZONE ${venues.timezone})::date`,
  ];
  if (opts?.country) conditions.push(eq(venues.country, opts.country));

  const rows = await database
    .select({
      raceDaySlug: raceDays.slug,
      onDate: raceDays.onDate,
      venueSlug: venues.slug,
      venueNameEn: venues.nameEn,
      venueNameJa: venues.nameJa,
      country: venues.country,
      region: venues.region,
      status: raceDays.status,
      dayDateStatus: raceDays.dateStatus,
      raceSlug: raceSeries.slug,
      raceNameEn: raceSeries.nameEn,
      raceNameJa: raceSeries.nameJa,
      grade: races.grade,
      localGrade: races.localGrade,
      obstacle: races.obstacle,
      dateStatus: races.dateStatus,
      startsAt: races.startsAt,
      distanceM: races.distanceM,
    })
    .from(races)
    .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
    .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(and(...conditions));

  const ranked = rankBiggestRaceDays(rows, opts?.limit ?? 5);
  const allSlugs = ranked.flatMap((item) => item.daySlugs);
  const prices = await queryDayMinPrices(database, allSlugs);
  return ranked.map((item) => ({ ...item, minPrice: pickLowestPrice(item.daySlugs, prices) }));
}
