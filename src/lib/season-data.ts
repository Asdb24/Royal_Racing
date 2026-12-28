import { and, eq, or, sql, type SQL } from 'drizzle-orm';
import { unstable_cache } from 'next/cache';
import { connection } from 'next/server';
import { db, type Db } from '@/db/client';
import { escapeLikePattern } from '@/db/like';
import { raceDays, raceSeries, races, venues } from '@/db/schema';
import type { VenueListItem } from '@/modules/catalog';
import { listRaces, type Country, type Grade, type RaceListResult, type Surface } from '@/modules/race-days';
import { CacheSkipError, normalizeSeasonFiltersForCache, toFiniteRaceFilters } from './cache-keys';
import { reviveDates } from './cache-tags';
import { getCachedRaces, getCachedVenues } from './page-data';
import { toSeasonFilters, type SeasonQueryParams } from './season-params';

const FULL_SEASON_START = new Date('2027-01-01T00:00:00Z');
const DEFAULT_REVALIDATE_SECONDS = 300;
const EMPTY_RACE_RESULT: RaceListResult = { items: [], total: 0, page: 1, pages: 1 };

export interface SeasonMapVenue {
  slug: string;
  nameEn: string;
  nameJa: string | null;
  country: Country;
  region: string;
  lat: number;
  lng: number;
  raceCount: number;
}

export interface SeasonRegionOption {
  country: Country;
  region: string;
}

export interface SeasonPageData {
  races: RaceListResult;
  mapVenues: SeasonMapVenue[];
  venuesBySlug: Record<string, VenueListItem>;
  regions: SeasonRegionOption[];
}

function buildVenueCountConditions(params: SeasonQueryParams, nowIso: string): SQL[] {
  const conditions: SQL[] = [];
  if (params.country) conditions.push(eq(venues.country, params.country));
  if (params.region) conditions.push(sql`lower(${venues.region}) = lower(${params.region})`);
  if (params.grade) conditions.push(eq(races.grade, params.grade));
  if (params.surface) conditions.push(eq(races.surface, params.surface));
  if (params.month !== undefined) {
    conditions.push(sql`EXTRACT(MONTH FROM ${raceDays.onDate})::int = ${params.month}`);
  } else {
    conditions.push(sql`${raceDays.onDate} >= (${nowIso}::timestamptz AT TIME ZONE ${venues.timezone})::date`);
  }
  if (params.q) {
    const pattern = `%${escapeLikePattern(params.q)}%`;
    conditions.push(
      or(
        sql`${raceSeries.nameEn} ILIKE ${pattern} ESCAPE '\\'`,
        sql`coalesce(${raceSeries.nameJa}, '') ILIKE ${pattern} ESCAPE '\\'`,
      )!,
    );
  }
  return conditions;
}

export async function queryFilteredVenueCounts(
  database: Db,
  params: SeasonQueryParams,
  opts?: { now?: Date },
): Promise<Array<{ slug: string; raceCount: number }>> {
  const referenceNow = params.view === 'all' && params.month === undefined ? FULL_SEASON_START : (opts?.now ?? new Date());
  const conditions = buildVenueCountConditions(params, referenceNow.toISOString());
  return database
    .select({ slug: venues.slug, raceCount: sql<number>`count(${races.id})::int` })
    .from(races)
    .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
    .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .groupBy(venues.slug);
}

const cachedAllSeasonRacesTuple = unstable_cache(
  async (countryKey: string, regionKey: string, gradeKey: string, surfaceKey: string, pageKey: string) => {
    const result = await listRaces(
      db(),
      {
        ...(countryKey ? { country: countryKey as Country } : {}),
        ...(regionKey ? { region: regionKey } : {}),
        ...(gradeKey ? { grade: gradeKey as Grade } : {}),
        ...(surfaceKey ? { surface: surfaceKey as Surface } : {}),
        page: Number(pageKey) || 1,
      },
      { now: FULL_SEASON_START },
    );
    if (result.total === 0) throw new CacheSkipError();
    return result;
  },
  ['season-all-races'],
  { tags: ['races', 'venues'], revalidate: DEFAULT_REVALIDATE_SECONDS },
);

const cachedVenueCountsTuple = unstable_cache(
  async (countryKey: string, regionKey: string, monthKey: string, gradeKey: string, surfaceKey: string, viewKey: string) => {
    const rows = await queryFilteredVenueCounts(db(), {
      country: countryKey ? (countryKey as Country) : undefined,
      region: regionKey || undefined,
      month: monthKey ? Number(monthKey) : undefined,
      grade: gradeKey ? (gradeKey as Grade) : undefined,
      surface: surfaceKey ? (surfaceKey as Surface) : undefined,
      view: viewKey === 'all' ? 'all' : undefined,
      page: 1,
    });
    if (rows.length === 0) throw new CacheSkipError();
    return rows;
  },
  ['season-venue-counts'],
  { tags: ['races', 'venues'], revalidate: DEFAULT_REVALIDATE_SECONDS },
);

function buildRegionOptions(allVenues: readonly VenueListItem[]): SeasonRegionOption[] {
  const seen = new Set<string>();
  const out: SeasonRegionOption[] = [];
  for (const v of allVenues) {
    const key = `${v.country}:${v.region}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ country: v.country, region: v.region });
    }
  }
  return out.sort((a, b) => a.country.localeCompare(b.country) || a.region.localeCompare(b.region));
}

function buildMapVenues(
  allVenues: readonly VenueListItem[],
  counts: readonly { slug: string; raceCount: number }[],
  countryFilter?: Country,
): SeasonMapVenue[] {
  const countBySlug = new Map(counts.map((c) => [c.slug, c.raceCount]));
  return allVenues
    .filter((v) => (!countryFilter || v.country === countryFilter) && (countBySlug.get(v.slug) ?? 0) > 0)
    .map((v) => ({
      slug: v.slug,
      nameEn: v.nameEn,
      nameJa: v.nameJa,
      country: v.country,
      region: v.region,
      lat: v.lat,
      lng: v.lng,
      raceCount: countBySlug.get(v.slug) ?? 0,
    }))
    .sort((a, b) => b.raceCount - a.raceCount || a.nameEn.localeCompare(b.nameEn));
}

async function fetchFullSeasonRaces(
  params: SeasonQueryParams,
  canonicalRegion: string | null | undefined,
): Promise<RaceListResult> {
  if (canonicalRegion === null) return EMPTY_RACE_RESULT;
  const normalized = normalizeSeasonFiltersForCache(toSeasonFilters(params));
  if (normalized.hasSearch) {
    return listRaces(
      db(),
      { ...toFiniteRaceFilters(normalized, canonicalRegion, normalized.requestedPage), q: normalized.q },
      { now: FULL_SEASON_START },
    );
  }
  const fetchPage = async (page: number): Promise<RaceListResult> => {
    try {
      return reviveDates(
        await cachedAllSeasonRacesTuple(
          normalized.country ?? '',
          canonicalRegion ?? '',
          normalized.grade ?? '',
          normalized.surface ?? '',
          String(page),
        ),
      );
    } catch (error) {
      if (error instanceof CacheSkipError) return EMPTY_RACE_RESULT;
      throw error;
    }
  };
  if (normalized.requestedPage <= 1) return fetchPage(1);
  const first = await fetchPage(1);
  if (first.total === 0) return EMPTY_RACE_RESULT;
  const clamped = Math.min(normalized.requestedPage, first.pages);
  return clamped === 1 ? first : fetchPage(clamped);
}

export async function getCachedSeasonPageData(params: SeasonQueryParams): Promise<SeasonPageData> {
  await connection();
  const normalized = normalizeSeasonFiltersForCache(toSeasonFilters(params));
  const allVenues = await getCachedVenues();
  const venuesBySlug: Record<string, VenueListItem> = {};
  for (const venue of allVenues) venuesBySlug[venue.slug] = venue;

  const lowerRegion = normalized.regionRaw?.toLowerCase();
  const canonicalRegion = lowerRegion
    ? allVenues.find((v) => v.region.toLowerCase() === lowerRegion)?.region ?? null
    : undefined;
  if (canonicalRegion === null) {
    return { races: EMPTY_RACE_RESULT, mapVenues: [], venuesBySlug, regions: buildRegionOptions(allVenues) };
  }

  const sanitizedParams: SeasonQueryParams = {
    ...toFiniteRaceFilters(normalized, canonicalRegion, normalized.requestedPage),
    q: normalized.q,
    view: params.view === 'all' ? 'all' : undefined,
  };
  const useFullSeason = sanitizedParams.view === 'all' && sanitizedParams.month === undefined;
  const racesPromise = useFullSeason
    ? fetchFullSeasonRaces(sanitizedParams, canonicalRegion)
    : getCachedRaces(toSeasonFilters(sanitizedParams));
  const countsPromise = normalized.hasSearch
    ? queryFilteredVenueCounts(db(), sanitizedParams)
    : cachedVenueCountsTuple(
        normalized.country ?? '',
        canonicalRegion ?? '',
        normalized.month !== undefined ? String(normalized.month) : '',
        normalized.grade ?? '',
        normalized.surface ?? '',
        useFullSeason ? 'all' : '',
      ).catch((error: unknown) => {
        if (error instanceof CacheSkipError) return [];
        throw error;
      });

  const [raceResult, countRows] = await Promise.all([racesPromise, countsPromise]);
  return {
    races: raceResult,
    mapVenues: buildMapVenues(allVenues, countRows, normalized.country),
    venuesBySlug,
    regions: buildRegionOptions(allVenues),
  };
}
