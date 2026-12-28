import { and, asc, ne, sql } from 'drizzle-orm';
import { raceDays, races } from '@/db/schema';
import { cachedPageQuery } from '@/lib/page-data';

export interface SeasonRaceRow {
  season: number;
  count: number;
}

export interface CurrentSeasonSummary {
  seasonYear: number;
  raceCount: number;
}

export function pickCurrentSeasonSummary(
  rows: readonly SeasonRaceRow[],
): CurrentSeasonSummary | null {
  const valid = [...rows]
    .filter((r) => Number.isFinite(r.season) && r.count > 0)
    .sort((a, b) => a.season - b.season);
  const current = valid[0];
  if (!current) return null;
  return { seasonYear: current.season, raceCount: current.count };
}

export const getCachedCurrentSeasonSummary = cachedPageQuery(
  ['home-current-season'],
  ['races'],
  async (database): Promise<CurrentSeasonSummary | null> => {
    const upcomingRows = await database
      .select({
        season: races.season,
        count: sql<number>`count(*)::int`,
      })
      .from(races)
      .innerJoin(raceDays, sql`${races.raceDayId} = ${raceDays.id}`)
      .where(and(ne(raceDays.status, 'draft'), sql`${raceDays.onDate} >= CURRENT_DATE`))
      .groupBy(races.season)
      .orderBy(asc(races.season));

    const picked = pickCurrentSeasonSummary(upcomingRows);
    if (picked) return picked;

    const allRows = await database
      .select({
        season: races.season,
        count: sql<number>`count(*)::int`,
      })
      .from(races)
      .innerJoin(raceDays, sql`${races.raceDayId} = ${raceDays.id}`)
      .where(ne(raceDays.status, 'draft'))
      .groupBy(races.season)
      .orderBy(asc(races.season));

    return pickCurrentSeasonSummary(allRows.slice(-1));
  },
);
