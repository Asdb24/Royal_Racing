import { unstable_cache } from 'next/cache';
import { connection } from 'next/server';
import { db } from '@/db/client';
import {
  listRaces,
  type Country,
  type Grade,
  type RaceListResult,
  type SeasonFilters,
  type Surface,
} from '@/modules/race-days';
import {
  CacheSkipError,
  normalizeSeasonFiltersForCache,
  toFiniteRaceFilters,
} from './cache-keys';
import { reviveDates } from './cache-tags';

const DEFAULT_REVALIDATE_SECONDS = 300;
const EMPTY_RACE_RESULT: RaceListResult = { items: [], total: 0, page: 1, pages: 1 };

const cachedRacesTuple = unstable_cache(
  async (
    countryKey: string,
    regionKey: string,
    monthKey: string,
    gradeKey: string,
    surfaceKey: string,
    pageKey: string,
  ) => {
    const filters: SeasonFilters = { page: Number(pageKey) || 1 };
    if (countryKey) filters.country = countryKey as Country;
    if (regionKey) filters.region = regionKey;
    if (monthKey) filters.month = Number(monthKey);
    if (gradeKey) filters.grade = gradeKey as Grade;
    if (surfaceKey) filters.surface = surfaceKey as Surface;
    const result = await listRaces(db(), filters);
    if (result.total === 0) {
      throw new CacheSkipError();
    }
    return result;
  },
  ['list-races'],
  { tags: ['races', 'venues'], revalidate: DEFAULT_REVALIDATE_SECONDS },
);

async function fetchRacesTupleSafe(
  filters: SeasonFilters,
  page: number,
): Promise<RaceListResult> {
  try {
    const value = await cachedRacesTuple(
      filters.country ?? '',
      filters.region ?? '',
      filters.month !== undefined ? String(filters.month) : '',
      filters.grade ?? '',
      filters.surface ?? '',
      String(page),
    );
    return reviveDates(value);
  } catch (error) {
    if (error instanceof CacheSkipError) {
      return EMPTY_RACE_RESULT;
    }
    throw error;
  }
}

export async function queryCachedRaces(
  filters: SeasonFilters,
  resolveRegion: (regionRaw: string | undefined) => Promise<string | null | undefined>,
): Promise<RaceListResult> {
  await connection();
  const normalized = normalizeSeasonFiltersForCache(filters);
  if (normalized.hasSearch) {
    return listRaces(db(), {
      ...toFiniteRaceFilters(normalized, normalized.regionRaw, normalized.requestedPage),
      q: normalized.q,
    });
  }

  const canonicalRegion = await resolveRegion(normalized.regionRaw);
  if (canonicalRegion === null) {
    return EMPTY_RACE_RESULT;
  }

  const finite = toFiniteRaceFilters(normalized, canonicalRegion, 1);
  if (normalized.requestedPage === 1) {
    return fetchRacesTupleSafe(finite, 1);
  }

  const firstPage = await fetchRacesTupleSafe(finite, 1);
  if (firstPage.total === 0) {
    return EMPTY_RACE_RESULT;
  }
  const realPage = Math.min(normalized.requestedPage, firstPage.pages);
  return realPage === 1 ? firstPage : fetchRacesTupleSafe(finite, realPage);
}
