import { revalidateTag, unstable_cache } from 'next/cache';
import { connection } from 'next/server';
import { db, type Db } from '@/db/client';
import {
  getHorse,
  getJockey,
  getVenue,
  listHorses,
  listJockeys,
  listVenues,
} from '@/modules/catalog';
import {
  getRaceDay,
  listFeaturedRaceDays,
  listRaces,
  type SeasonFilters,
} from '@/modules/race-days';
import {
  ALL_CONTENT_CACHE_TAGS,
  CONTENT_CACHE_TAGS,
  reviveDates,
  type ContentCacheTag,
} from './cache-tags';

export { ALL_CONTENT_CACHE_TAGS, CONTENT_CACHE_TAGS, type ContentCacheTag };

const DEFAULT_REVALIDATE_SECONDS = 300;

export async function getPageDb(): Promise<Db> {
  await connection();
  return db();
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

export function revalidateContentTags(
  tags?: readonly ContentCacheTag[],
): ContentCacheTag[] {
  const target = tags && tags.length > 0 ? [...new Set(tags)] : [...ALL_CONTENT_CACHE_TAGS];
  for (const tag of target) {
    revalidateTag(tag, { expire: 0 });
  }
  return target;
}

export const getCachedFeaturedRaceDays = cachedPageQuery(
  ['featured-race-days'],
  ['races', 'venues'],
  (database) => listFeaturedRaceDays(database),
);

export const getCachedRaces = cachedPageQuery(
  ['list-races'],
  ['races', 'venues'],
  (database, filters: SeasonFilters) => listRaces(database, filters),
);

export const getCachedRaceDay = cachedPageQuery(
  ['race-day-detail'],
  ['races', 'venues'],
  (database, slug: string) => getRaceDay(database, slug),
);

export const getCachedVenues = cachedPageQuery(
  ['list-venues'],
  ['venues'],
  (database, opts?: { country?: 'US' | 'JP' }) => listVenues(database, opts),
);

export const getCachedVenue = cachedPageQuery(
  ['venue-detail'],
  ['venues', 'races'],
  (database, slug: string) => getVenue(database, slug),
);

export const getCachedHorses = cachedPageQuery(
  ['list-horses'],
  ['horses'],
  (
    database,
    opts?: {
      country?: 'US' | 'JP';
      legend?: boolean;
      q?: string;
      sort?: 'name' | 'wins' | 'year';
    },
  ) => listHorses(database, opts),
);

export const getCachedHorse = cachedPageQuery(
  ['horse-detail'],
  ['horses', 'venues'],
  (database, slug: string) => getHorse(database, slug),
);

export const getCachedJockeys = cachedPageQuery(
  ['list-jockeys'],
  ['horses'],
  (database, opts?: { country?: 'US' | 'JP'; q?: string }) =>
    listJockeys(database, opts),
);

export const getCachedJockey = cachedPageQuery(
  ['jockey-detail'],
  ['horses'],
  (database, slug: string) => getJockey(database, slug),
);
