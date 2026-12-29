import { unstable_cache } from 'next/cache';
import { connection } from 'next/server';
import { db } from '@/db/client';
import type { VenueListItem } from '@/modules/catalog';
import type { Country, RaceListResult } from '@/modules/race-days';
import {
  CacheSkipError,
  normalizeCountry,
  normalizeDiscipline,
  normalizeGradeFilter,
  normalizeSeasonFiltersForCache,
  normalizeSurface,
  toFiniteRaceFilters,
} from './cache-keys';
import { reviveDates } from './cache-tags';
import { getCachedVenues } from './page-data';
import { resolveCanonicalRegion } from './region-match';
import { queryBiggestRaceDays } from './season-highlights-query';
import { toSeasonFilters, type SeasonQueryParams } from './season-params';
import {
  queryAvailableSeasons,
  queryDayMinPrices,
  queryFilteredVenueCounts,
  querySeasonRaces,
  resolveDefaultSeason,
  SEASON_PAGE_SIZE,
  type AvailableSeason,
  type BiggestRaceDayItem,
  type DayMinPrice,
} from './season-queries';

export {
  queryAvailableSeasons,
  queryBiggestRaceDays,
  queryDayMinPrices,
  queryFilteredVenueCounts,
  querySeasonRaces,
  resolveDefaultSeason,
  SEASON_PAGE_SIZE,
  type AvailableSeason,
  type BiggestRaceDayItem,
  type DayMinPrice,
};

const REVALIDATE_SECONDS = 300;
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
  seasons: AvailableSeason[];
  activeSeason: number;
  activeSeasonInfo: AvailableSeason | null;
  biggestRaceDays: BiggestRaceDayItem[];
  dayPricesBySlug: Record<string, DayMinPrice>;
  mapVenues: SeasonMapVenue[];
  venuesBySlug: Record<string, VenueListItem>;
  regions: SeasonRegionOption[];
  appliedRegion: string | undefined;
}

const cachedAvailableSeasons = unstable_cache(
  async () => {
    const rows = await queryAvailableSeasons(db());
    if (rows.length === 0) throw new CacheSkipError();
    return rows;
  },
  ['season-available-years'],
  { tags: ['races', 'venues'], revalidate: REVALIDATE_SECONDS },
);

const cachedSeasonRacesTuple = unstable_cache(
  async (
    seasonKey: string, countryKey: string, regionKey: string,
    monthKey: string, gradeKey: string, disciplineKey: string,
    surfaceKey: string, viewKey: string, pageKey: string,
  ) => {
    const result = await querySeasonRaces(db(), {
      country: normalizeCountry(countryKey),
      region: regionKey || undefined,
      month: monthKey ? Number(monthKey) : undefined,
      grade: normalizeGradeFilter(gradeKey),
      discipline: normalizeDiscipline(disciplineKey),
      surface: normalizeSurface(surfaceKey),
      view: viewKey === 'all' ? 'all' : undefined,
      page: Number(pageKey) || 1,
    }, Number(seasonKey));
    if (result.total === 0) throw new CacheSkipError();
    return result;
  },
  ['season-races-by-year-v2'],
  { tags: ['races', 'venues'], revalidate: REVALIDATE_SECONDS },
);

const cachedBiggestDaysTuple = unstable_cache(
  async (seasonKey: string, countryKey: string) => {
    const rows = await queryBiggestRaceDays(db(), Number(seasonKey), {
      country: normalizeCountry(countryKey),
      limit: 5,
    });
    if (rows.length === 0) throw new CacheSkipError();
    return rows;
  },
  ['season-biggest-days-v2'],
  { tags: ['races', 'venues'], revalidate: REVALIDATE_SECONDS },
);

const cachedVenueCountsTuple = unstable_cache(
  async (
    seasonKey: string, countryKey: string, regionKey: string,
    monthKey: string, gradeKey: string, disciplineKey: string,
    surfaceKey: string, viewKey: string,
  ) => {
    const rows = await queryFilteredVenueCounts(db(), {
      country: normalizeCountry(countryKey),
      region: regionKey || undefined,
      month: monthKey ? Number(monthKey) : undefined,
      grade: normalizeGradeFilter(gradeKey),
      discipline: normalizeDiscipline(disciplineKey),
      surface: normalizeSurface(surfaceKey),
      view: viewKey === 'all' ? 'all' : undefined,
      page: 1,
    }, { season: Number(seasonKey) });
    if (rows.length === 0) throw new CacheSkipError();
    return rows;
  },
  ['season-venue-counts-v3'],
  { tags: ['races', 'venues'], revalidate: REVALIDATE_SECONDS },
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
      slug: v.slug, nameEn: v.nameEn, nameJa: v.nameJa, country: v.country,
      region: v.region, lat: v.lat, lng: v.lng, raceCount: countBySlug.get(v.slug) ?? 0,
    }))
    .sort((a, b) => b.raceCount - a.raceCount || a.nameEn.localeCompare(b.nameEn));
}

async function safeSkip<T>(promise: Promise<T>, fallback: T): Promise<T> {
  try {
    return await promise;
  } catch (error) {
    if (error instanceof CacheSkipError) return fallback;
    throw error;
  }
}

async function fetchRacesForSeason(
  params: SeasonQueryParams,
  season: number,
  canonicalRegion: string | undefined,
  hasSearch: boolean,
): Promise<RaceListResult> {
  if (hasSearch) return querySeasonRaces(db(), { ...params, region: canonicalRegion }, season);
  const fetchPage = async (page: number): Promise<RaceListResult> =>
    safeSkip(
      cachedSeasonRacesTuple(
        String(season), params.country ?? '', canonicalRegion ?? '',
        params.month !== undefined ? String(params.month) : '',
        params.grade ?? '', params.discipline ?? '', params.surface ?? '',
        params.view === 'all' ? 'all' : '', String(page),
      ).then((v) => reviveDates(v)),
      EMPTY_RACE_RESULT,
    );
  if (params.page <= 1) return fetchPage(1);
  const first = await fetchPage(1);
  if (first.total === 0) return EMPTY_RACE_RESULT;
  const clamped = Math.min(params.page, first.pages);
  return clamped === 1 ? first : fetchPage(clamped);
}

export async function getCachedSeasonPageData(params: SeasonQueryParams): Promise<SeasonPageData> {
  await connection();
  const normalized = normalizeSeasonFiltersForCache(toSeasonFilters(params));
  const [allVenues, seasons] = await Promise.all([
    getCachedVenues(),
    safeSkip(cachedAvailableSeasons(), []),
  ]);
  const venuesBySlug = Object.fromEntries(allVenues.map((v) => [v.slug, v]));
  const activeSeason = seasons.some((s) => s.season === params.season)
    ? params.season!
    : resolveDefaultSeason(seasons);
  const activeSeasonInfo = seasons.find((s) => s.season === activeSeason) ?? null;
  const regions = buildRegionOptions(allVenues);
  const biggestPromise = safeSkip(cachedBiggestDaysTuple(String(activeSeason), normalized.country ?? ''), []);

  const regionMatch = resolveCanonicalRegion(allVenues, normalized.country, normalized.regionRaw);
  if (regionMatch.kind === 'unknown') {
    return {
      races: EMPTY_RACE_RESULT, seasons, activeSeason, activeSeasonInfo,
      biggestRaceDays: await biggestPromise, dayPricesBySlug: {},
      mapVenues: [], venuesBySlug, regions, appliedRegion: undefined,
    };
  }
  const canonicalRegion = regionMatch.region;

  const sanitized: SeasonQueryParams = {
    ...toFiniteRaceFilters(normalized, canonicalRegion, normalized.requestedPage),
    season: activeSeason, q: normalized.q, view: params.view === 'all' ? 'all' : undefined,
  };
  const countsPromise = normalized.hasSearch
    ? queryFilteredVenueCounts(db(), sanitized, { season: activeSeason })
    : safeSkip(cachedVenueCountsTuple(
        String(activeSeason), normalized.country ?? '', canonicalRegion ?? '',
        normalized.month !== undefined ? String(normalized.month) : '',
        normalized.grade ?? '', normalized.discipline ?? '', normalized.surface ?? '',
        sanitized.view === 'all' ? 'all' : '',
      ), []);

  const [races, countRows, biggestRaceDays] = await Promise.all([
    fetchRacesForSeason(sanitized, activeSeason, canonicalRegion, normalized.hasSearch),
    countsPromise,
    biggestPromise,
  ]);
  const dayPricesBySlug = await queryDayMinPrices(db(), races.items.map((item) => item.raceDaySlug));
  return {
    races, seasons, activeSeason, activeSeasonInfo, biggestRaceDays,
    dayPricesBySlug, mapVenues: buildMapVenues(allVenues, countRows, normalized.country),
    venuesBySlug, regions, appliedRegion: canonicalRegion,
  };
}
