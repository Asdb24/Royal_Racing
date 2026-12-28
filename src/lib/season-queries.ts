import { and, asc, eq, inArray, ne, notInArray, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { escapeLikePattern } from '@/db/like';
import { normalizeSearchText } from '@/db/text';
import { raceDays, raceDayStands, raceSeries, races, venues } from '@/db/schema';
import type { Country, RaceListResult } from '@/modules/race-days';
import { rankBiggestRaceDays, type BiggestRaceDayItem } from './season-highlights-rank';
import type { SeasonQueryParams } from './season-params';

export { type BiggestRaceDayItem };
export const SEASON_PAGE_SIZE = 24;

export interface AvailableSeason {
  season: number;
  totalCount: number;
  tentativeCount: number;
  allTentative: boolean;
  earliestUpcomingDate: string | null;
}

export interface DayMinPrice {
  priceMinor: number;
  currency: 'USD' | 'JPY';
}

const GRADE_RANK_SQL = sql`CASE ${races.grade} WHEN 'G1' THEN 1 WHEN 'G2' THEN 2 WHEN 'G3' THEN 3 ELSE 4 END`;

function buildSeasonConditions(
  params: SeasonQueryParams,
  season: number | undefined,
  nowIso: string,
  includeDraftFilter: boolean,
): SQL[] {
  const conditions: SQL[] = [];
  if (includeDraftFilter) conditions.push(ne(raceDays.status, 'draft'));
  if (season !== undefined) conditions.push(eq(races.season, season));
  if (params.view !== 'all') {
    conditions.push(sql`${raceDays.onDate} >= (${nowIso}::timestamptz AT TIME ZONE ${venues.timezone})::date`);
  }
  if (params.country) conditions.push(eq(venues.country, params.country));
  const region = params.region ? normalizeSearchText(params.region) : '';
  if (region.length > 0) conditions.push(sql`lower(${venues.region}) = lower(${region})`);
  if (params.grade) conditions.push(eq(races.grade, params.grade));
  if (params.surface) conditions.push(eq(races.surface, params.surface));
  if (params.month !== undefined) {
    conditions.push(sql`EXTRACT(MONTH FROM ${raceDays.onDate})::int = ${params.month}`);
  }
  const q = params.q ? normalizeSearchText(params.q) : '';
  if (q.length > 0) {
    const pattern = `%${escapeLikePattern(q)}%`;
    conditions.push(
      or(
        sql`${raceSeries.nameEn} ILIKE ${pattern} ESCAPE '\\'`,
        sql`coalesce(${raceSeries.nameJa}, '') ILIKE ${pattern} ESCAPE '\\'`,
      )!,
    );
  }
  return conditions;
}

export async function queryAvailableSeasons(
  database: Db,
  opts?: { now?: Date },
): Promise<AvailableSeason[]> {
  const nowIso = (opts?.now ?? new Date()).toISOString();
  const rows = await database
    .select({
      season: races.season,
      totalCount: sql<number>`count(*)::int`,
      tentativeCount: sql<number>`count(*) FILTER (WHERE ${races.dateStatus} = 'tentative')::int`,
      earliestUpcomingDate: sql<string | null>`min(${raceDays.onDate}) FILTER (WHERE ${raceDays.onDate} >= (${nowIso}::timestamptz AT TIME ZONE ${venues.timezone})::date)::text`,
    })
    .from(races)
    .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(ne(raceDays.status, 'draft'))
    .groupBy(races.season)
    .orderBy(asc(races.season));

  return rows.map((row) => ({
    season: row.season,
    totalCount: row.totalCount,
    tentativeCount: row.tentativeCount,
    allTentative: row.totalCount > 0 && row.tentativeCount === row.totalCount,
    earliestUpcomingDate: row.earliestUpcomingDate,
  }));
}

export function resolveDefaultSeason(
  seasons: readonly AvailableSeason[],
  now: Date = new Date(),
): number {
  const withUpcoming = seasons
    .filter((s) => s.earliestUpcomingDate !== null)
    .sort((a, b) => (a.earliestUpcomingDate ?? '').localeCompare(b.earliestUpcomingDate ?? ''));
  if (withUpcoming[0]) return withUpcoming[0].season;
  if (seasons.length > 0) return seasons[seasons.length - 1]!.season;
  return now.getUTCFullYear();
}

export async function querySeasonRaces(
  database: Db,
  params: SeasonQueryParams,
  season: number,
  opts?: { now?: Date },
): Promise<RaceListResult> {
  const nowIso = (opts?.now ?? new Date()).toISOString();
  const whereClause = and(...buildSeasonConditions(params, season, nowIso, true));
  const [countRow] = await database
    .select({ total: sql<number>`count(*)::int` })
    .from(races)
    .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
    .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(whereClause);

  const total = countRow?.total ?? 0;
  if (total === 0) return { items: [], total: 0, page: 1, pages: 1 };

  const pages = Math.max(1, Math.ceil(total / SEASON_PAGE_SIZE));
  const page = Math.min(Math.max(1, params.page), pages);
  const items = await database
    .select({
      id: races.id,
      slug: raceSeries.slug,
      nameEn: raceSeries.nameEn,
      nameJa: raceSeries.nameJa,
      season: races.season,
      raceDaySlug: raceDays.slug,
      venueSlug: venues.slug,
      venueNameEn: venues.nameEn,
      venueNameJa: venues.nameJa,
      country: venues.country,
      region: venues.region,
      timezone: venues.timezone,
      onDate: raceDays.onDate,
      startsAt: races.startsAt,
      dateStatus: races.dateStatus,
      raceDayDateStatus: raceDays.dateStatus,
      status: raceDays.status,
      grade: races.grade,
      pendingGrade: races.pendingGrade,
      surface: races.surface,
      distanceM: races.distanceM,
      obstacle: races.obstacle,
    })
    .from(races)
    .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
    .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(whereClause)
    .orderBy(asc(raceDays.onDate), GRADE_RANK_SQL, asc(raceSeries.slug), asc(races.id))
    .limit(SEASON_PAGE_SIZE)
    .offset((page - 1) * SEASON_PAGE_SIZE);

  return { items, total, page, pages };
}

export async function queryDayMinPrices(
  database: Db,
  raceDaySlugs: readonly string[],
): Promise<Record<string, DayMinPrice>> {
  const unique = [...new Set(raceDaySlugs)];
  if (unique.length === 0) return {};
  const rows = await database
    .select({
      slug: raceDays.slug,
      priceMinor: sql<number>`min(${raceDayStands.priceMinor})::int`,
      currency: sql<'USD' | 'JPY'>`min(${raceDayStands.currency}::text)`,
    })
    .from(raceDayStands)
    .innerJoin(raceDays, eq(raceDayStands.raceDayId, raceDays.id))
    .where(inArray(raceDays.slug, unique))
    .groupBy(raceDays.slug);

  const out: Record<string, DayMinPrice> = {};
  for (const row of rows) {
    out[row.slug] = { priceMinor: row.priceMinor, currency: row.currency };
  }
  return out;
}

export async function queryFilteredVenueCounts(
  database: Db,
  params: SeasonQueryParams,
  opts?: { now?: Date; season?: number },
): Promise<Array<{ slug: string; raceCount: number }>> {
  const nowIso = (opts?.now ?? new Date()).toISOString();
  const effectiveParams: SeasonQueryParams =
    params.month !== undefined && params.season === undefined && opts?.season === undefined
      ? { ...params, view: 'all' }
      : params;
  const conditions = buildSeasonConditions(effectiveParams, opts?.season ?? params.season, nowIso, false);
  return database
    .select({ slug: venues.slug, raceCount: sql<number>`count(${races.id})::int` })
    .from(races)
    .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
    .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .groupBy(venues.slug);
}

export async function queryBiggestRaceDays(
  database: Db,
  season: number,
  opts?: { country?: Country; now?: Date; limit?: number },
): Promise<BiggestRaceDayItem[]> {
  const nowIso = (opts?.now ?? new Date()).toISOString();
  const conditions: SQL[] = [
    eq(races.season, season),
    notInArray(raceDays.status, ['draft', 'cancelled']),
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
  const prices = await queryDayMinPrices(database, ranked.map((item) => item.raceDaySlug));
  return ranked.map((item) => ({ ...item, minPrice: prices[item.raceDaySlug] ?? null }));
}
