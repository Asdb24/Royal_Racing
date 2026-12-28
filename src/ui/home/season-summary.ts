import { and, asc, eq, ne, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceDays, races, venues } from '@/db/schema';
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

export async function queryCurrentSeasonSummary(
  database: Db,
  opts?: { now?: Date },
): Promise<CurrentSeasonSummary | null> {
  const nowIso = (opts?.now ?? new Date()).toISOString();
  const upcomingRows = await database
    .select({
      season: races.season,
      count: sql<number>`count(*)::int`,
    })
    .from(races)
    .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(
      and(
        ne(raceDays.status, 'draft'),
        sql`${raceDays.onDate} >= (${nowIso}::timestamptz AT TIME ZONE ${venues.timezone})::date`,
      ),
    )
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
    .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
    .where(ne(raceDays.status, 'draft'))
    .groupBy(races.season)
    .orderBy(asc(races.season));

  return pickCurrentSeasonSummary(allRows.slice(-1));
}

export const getCachedCurrentSeasonSummary = cachedPageQuery(
  ['home-current-season'],
  ['races'],
  (database) => queryCurrentSeasonSummary(database),
);
