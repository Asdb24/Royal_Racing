import { revalidateTag, unstable_cache } from 'next/cache';
import { connection } from 'next/server';
import { db, type Db } from '@/db/client';
import {
  getHorse,
  getJockey,
  getVenue,
  listHorses,
  listJockeys,
  listJockeysWithHorses,
  listVenues,
} from '@/modules/catalog';
import {
  DEFAULT_BOOKING_LIMITS,
  getLimits,
  type BookingLimits,
} from '@/modules/booking';
import {
  getRaceDay,
  listFeaturedRaceDays,
  type Country,
  type RaceListResult,
  type SeasonFilters,
} from '@/modules/race-days';
import {
  CacheSkipError,
  normalizeCountry,
  normalizeHorseSort,
  normalizeSlug,
} from './cache-keys';
import {
  ALL_CONTENT_CACHE_TAGS,
  CONTENT_CACHE_TAGS,
  reviveDates,
  type ContentCacheTag,
} from './cache-tags';
import { clearEntityExistsCache } from './entity-exists-cache';
import { queryCachedRaces } from './race-page-cache';

export { ALL_CONTENT_CACHE_TAGS, CONTENT_CACHE_TAGS, type ContentCacheTag };

const DEFAULT_REVALIDATE_SECONDS = 300;

export async function getPageDb(): Promise<Db> {
  await connection();
  return db();
}

export async function loadPublicBookingLimits(): Promise<BookingLimits> {
  await connection();
  try {
    return await getLimits(db());
  } catch {
    return DEFAULT_BOOKING_LIMITS;
  }
}

export function cachedPageQuery<TArgs extends readonly unknown[], TResult>(
  keyParts: readonly string[],
  tags: readonly ContentCacheTag[],
  fn: (database: Db, ...args: TArgs) => Promise<TResult>,
  opts?: { revalidate?: number },
): (...args: TArgs) => Promise<TResult> {
  const cached = unstable_cache(
    async (...args: TArgs) => fn(db(), ...args),
    [...keyParts],
    {
      tags: [...tags],
      revalidate: opts?.revalidate ?? DEFAULT_REVALIDATE_SECONDS,
    },
  );

  return async (...args: TArgs): Promise<TResult> => {
    await connection();
    const value = await cached(...args);
    return reviveDates(value);
  };
}

function cachedNonNullBySlug<TResult>(
  keyParts: readonly string[],
  tags: readonly ContentCacheTag[],
  fn: (database: Db, slug: string) => Promise<TResult | null>,
): (slug: string) => Promise<TResult | null> {
  const cached = unstable_cache(
    async (normalizedSlug: string) => {
      const value = await fn(db(), normalizedSlug);
      if (value === null) throw new CacheSkipError();
      return value;
    },
    [...keyParts],
    { tags: [...tags], revalidate: DEFAULT_REVALIDATE_SECONDS },
  );

  return async (slug: string): Promise<TResult | null> => {
    const normalized = normalizeSlug(slug);
    if (!normalized) return null;
    await connection();
    try {
      return reviveDates(await cached(normalized));
    } catch (error) {
      if (error instanceof CacheSkipError) return null;
      throw error;
    }
  };
}

export function revalidateContentTags(
  tags?: readonly ContentCacheTag[],
): ContentCacheTag[] {
  const target = tags && tags.length > 0 ? [...new Set(tags)] : [...ALL_CONTENT_CACHE_TAGS];
  for (const tag of target) {
    revalidateTag(tag, { expire: 0 });
  }
  clearEntityExistsCache();
  return target;
}

export const getCachedFeaturedRaceDays = cachedPageQuery(
  ['featured-race-days'],
  ['races', 'venues'],
  (database) => listFeaturedRaceDays(database),
);

const cachedVenuesByCountry = unstable_cache(
  async (countryKey: '' | 'US' | 'JP') =>
    listVenues(db(), countryKey ? { country: countryKey } : undefined),
  ['list-venues'],
  { tags: ['venues'], revalidate: DEFAULT_REVALIDATE_SECONDS },
);

export async function getCachedVenues(opts?: { country?: Country }) {
  await connection();
  const value = await cachedVenuesByCountry(normalizeCountry(opts?.country) ?? '');
  return reviveDates(value);
}

export async function getCachedRaces(filters: SeasonFilters): Promise<RaceListResult> {
  return queryCachedRaces(filters, async (regionRaw) => {
    if (!regionRaw) return undefined;
    const venues = await getCachedVenues();
    const lower = regionRaw.toLowerCase();
    return venues.find((venue) => venue.region.toLowerCase() === lower)?.region ?? null;
  });
}

export const getCachedRaceDay = cachedNonNullBySlug(
  ['race-day-detail'],
  ['races', 'venues'],
  (database, slug) => getRaceDay(database, slug),
);

export const getCachedVenue = cachedNonNullBySlug(
  ['venue-detail'],
  ['venues', 'races'],
  (database, slug) => getVenue(database, slug),
);

const cachedHorsesTuple = unstable_cache(
  async (countryKey: string, legendKey: '0' | '1', sortKey: 'name' | 'wins' | 'year') =>
    listHorses(db(), {
      ...(countryKey ? { country: countryKey as Country } : {}),
      ...(legendKey === '1' ? { legend: true } : {}),
      sort: sortKey,
    }),
  ['list-horses'],
  { tags: ['horses'], revalidate: DEFAULT_REVALIDATE_SECONDS },
);

export async function getCachedHorses(opts?: {
  country?: Country;
  legend?: boolean;
  q?: string;
  sort?: 'name' | 'wins' | 'year';
}) {
  await connection();
  if (opts?.q?.trim()) return listHorses(db(), opts);
  return reviveDates(
    await cachedHorsesTuple(
      normalizeCountry(opts?.country) ?? '',
      opts?.legend ? '1' : '0',
      normalizeHorseSort(opts?.sort),
    ),
  );
}

export const getCachedHorse = cachedNonNullBySlug(
  ['horse-detail'],
  ['horses', 'venues'],
  (database, slug) => getHorse(database, slug),
);

const cachedJockeysTuple = unstable_cache(
  async (countryKey: string) =>
    listJockeys(db(), countryKey ? { country: countryKey as Country } : undefined),
  ['list-jockeys'],
  { tags: ['horses'], revalidate: DEFAULT_REVALIDATE_SECONDS },
);

export async function getCachedJockeys(opts?: { country?: Country; q?: string }) {
  await connection();
  if (opts?.q?.trim()) return listJockeys(db(), opts);
  return reviveDates(await cachedJockeysTuple(normalizeCountry(opts?.country) ?? ''));
}

const cachedJockeysWithHorsesTuple = unstable_cache(
  async (countryKey: string) =>
    listJockeysWithHorses(db(), countryKey ? { country: countryKey as Country } : undefined),
  ['list-jockeys-with-horses'],
  { tags: ['horses'], revalidate: DEFAULT_REVALIDATE_SECONDS },
);

export async function getCachedJockeysWithHorses(opts?: { country?: Country; q?: string }) {
  await connection();
  if (opts?.q?.trim()) return listJockeysWithHorses(db(), opts);
  return reviveDates(await cachedJockeysWithHorsesTuple(normalizeCountry(opts?.country) ?? ''));
}

export const getCachedJockey = cachedNonNullBySlug(
  ['jockey-detail'],
  ['horses'],
  (database, slug) => getJockey(database, slug),
);
