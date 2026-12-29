import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: string[] = [];
const fetchCacheStore = new Map<string, string>();
const unstableCacheOpts: Array<{ keyParts?: string[]; options?: { tags?: string[]; revalidate?: number } }> = [];
const revalidatedCalls: Array<{ tag: string; profile: unknown }> = [];

vi.mock('next/server', () => ({
  connection: vi.fn(async () => {
    calls.push('connection');
  }),
}));

vi.mock('next/cache', () => ({
  unstable_cache: vi.fn(
    (
      fn: (...args: unknown[]) => Promise<unknown>,
      keyParts?: string[],
      options?: { tags?: string[]; revalidate?: number },
    ) => {
      unstableCacheOpts.push({ keyParts, options });
      return async (...args: unknown[]) => {
        const cacheKey = `${(keyParts ?? []).join(',')}:${JSON.stringify(args)}`;
        const hit = fetchCacheStore.get(cacheKey);
        if (hit !== undefined) {
          return JSON.parse(hit) as unknown;
        }
        // Matches Next.js 16 unstable-cache.js: throwing skips incrementalCache.set.
        const raw = await fn(...args);
        const serialized = JSON.stringify(raw);
        fetchCacheStore.set(cacheKey, serialized);
        return JSON.parse(serialized) as unknown;
      };
    },
  ),
  revalidateTag: vi.fn((tag: string, profile: unknown) => {
    revalidatedCalls.push({ tag, profile });
  }),
}));

const fakeDb = { kind: 'fake-db' };
vi.mock('@/db/client', () => ({
  db: vi.fn(() => {
    calls.push('db');
    return fakeDb;
  }),
}));

const listFeaturedRaceDaysMock = vi.fn(async () => [
  {
    raceSlug: 'tokyo-yushun',
    firstRaceAt: new Date('2027-05-30T01:00:00.000Z'),
    onDate: '2027-05-30',
  },
]);
const listRacesMock = vi.fn(async (_db: unknown, filters: { q?: string; region?: string; page: number }) => {
  if (filters.q) {
    return { items: [], total: 0, page: 1, pages: 1 };
  }
  if (filters.region && filters.region !== 'Tokyo') {
    return { items: [], total: 0, page: 1, pages: 1 };
  }
  const pages = 37;
  const page = Math.min(Math.max(1, filters.page), pages);
  return {
    items: [{ id: page, slug: `race-${page}` }],
    total: 865,
    page,
    pages,
  };
});
const getRaceDayMock = vi.fn(async (_db: unknown, slug: string) =>
  slug === 'tokyo-2027-05-30' ? { slug, onDate: '2027-05-30', firstRaceAt: new Date('2027-05-30T01:00:00.000Z') } : null,
);
vi.mock('@/modules/race-days', () => ({
  listFeaturedRaceDays: listFeaturedRaceDaysMock,
  listRaces: listRacesMock,
  getRaceDay: getRaceDayMock,
}));

const listVenuesMock = vi.fn(async () => [
  { slug: 'tokyo', country: 'JP', region: 'Tokyo' },
  { slug: 'churchill-downs', country: 'US', region: 'Kentucky' },
]);
const getVenueMock = vi.fn(async (_db: unknown, slug: string) =>
  slug === 'tokyo' ? { slug, nameEn: 'Tokyo' } : null,
);
const listHorsesMock = vi.fn(async () => [{ slug: 'deep-impact' }]);
const getHorseMock = vi.fn(async (_db: unknown, slug: string) =>
  slug === 'deep-impact' ? { slug, name: 'Deep Impact' } : null,
);
const listJockeysMock = vi.fn(async () => [{ slug: 'yutaka-take' }]);
const listJockeysWithHorsesMock = vi.fn(async () => [{ slug: 'yutaka-take', horses: [] }]);
const getJockeyMock = vi.fn(async (_db: unknown, slug: string) =>
  slug === 'yutaka-take' ? { slug, name: 'Yutaka Take' } : null,
);
vi.mock('@/modules/catalog', () => ({
  listVenues: listVenuesMock,
  getVenue: getVenueMock,
  listHorses: listHorsesMock,
  getHorse: getHorseMock,
  listJockeys: listJockeysMock,
  listJockeysWithHorses: listJockeysWithHorsesMock,
  getJockey: getJockeyMock,
}));

describe('page-data', () => {
  beforeEach(() => {
    calls.length = 0;
    fetchCacheStore.clear();
    unstableCacheOpts.length = 0;
    revalidatedCalls.length = 0;
    vi.clearAllMocks();
    vi.resetModules();
  });

  it('calls connection() before obtaining db() in getPageDb()', async () => {
    const { getPageDb } = await import('./page-data');
    const result = await getPageDb();
    expect(result).toBe(fakeDb);
    expect(calls).toEqual(['connection', 'db']);
  });

  it('calls connection(), applies cache tags, and revives Dates across JSON round-trip', async () => {
    const { getCachedFeaturedRaceDays } = await import('./page-data');
    const days = await getCachedFeaturedRaceDays();
    expect(calls[0]).toBe('connection');
    expect(days[0]?.firstRaceAt).toBeInstanceOf(Date);
    expect(days[0]?.firstRaceAt.toISOString()).toBe('2027-05-30T01:00:00.000Z');
    expect(days[0]?.onDate).toBe('2027-05-30');
    expect(unstableCacheOpts.some((c) => c.options?.tags?.includes('races') && c.options?.tags?.includes('venues'))).toBe(true);
  });

  it('wires cached query wrappers with expected tags', async () => {
    const mod = await import('./page-data');
    await mod.getCachedVenues();
    await mod.getCachedHorses();
    await mod.getCachedHorse('deep-impact');
    await mod.getCachedRaces({ page: 1 });
    expect(unstableCacheOpts.some((c) => c.options?.tags?.join(',') === 'venues')).toBe(true);
    expect(unstableCacheOpts.some((c) => c.options?.tags?.join(',') === 'horses')).toBe(true);
    expect(unstableCacheOpts.some((c) => c.options?.tags?.includes('horses') && c.options?.tags?.includes('venues'))).toBe(true);
  });

  it('revalidates requested or default content tags using Next 16 expire: 0 signature', async () => {
    const { revalidateContentTags } = await import('./page-data');
    expect(revalidateContentTags(['races', 'venues'])).toEqual(['races', 'venues']);
    expect(revalidatedCalls).toEqual([
      { tag: 'races', profile: { expire: 0 } },
      { tag: 'venues', profile: { expire: 0 } },
    ]);

    revalidatedCalls.length = 0;
    expect(revalidateContentTags()).toEqual(['races', 'venues', 'horses']);
    expect(revalidatedCalls).toHaveLength(3);
  });

  it('also forgets which addresses exist', async () => {
    const [{ revalidateContentTags }, cache] = await Promise.all([import('./page-data'), import('./entity-exists-cache')]);
    cache.rememberEntityExists('venues/new', false, cache.entityExistsGeneration());
    revalidateContentTags(['venues']);
    expect(cache.readEntityExists('venues/new')).toBeUndefined();
  });
});

describe('page-data cache poisoning protection', () => {
  beforeEach(() => {
    calls.length = 0;
    fetchCacheStore.clear();
    unstableCacheOpts.length = 0;
    revalidatedCalls.length = 0;
    vi.clearAllMocks();
    vi.resetModules();
  });

  it('writes 0 cache entries for 60 bogus search queries across races, horses, and jockeys', async () => {
    const mod = await import('./page-data');
    for (let i = 0; i < 60; i += 1) {
      await mod.getCachedRaces({ q: `bogus-${i}`, page: 1 });
      await mod.getCachedHorses({ q: `bogus-${i}` });
      await mod.getCachedJockeys({ q: `bogus-${i}` });
      await mod.getCachedJockeysWithHorses({ q: `bogus-${i}` });
    }
    expect(fetchCacheStore.size).toBe(0);
  });
});

describe('page-data jockeys-with-horses cache', () => {
  beforeEach(() => {
    calls.length = 0;
    fetchCacheStore.clear();
    unstableCacheOpts.length = 0;
    revalidatedCalls.length = 0;
    vi.clearAllMocks();
    vi.resetModules();
  });

  it('caches getCachedJockeysWithHorses when no search query is provided', async () => {
    const mod = await import('./page-data');
    await mod.getCachedJockeysWithHorses({ country: 'JP' });
    await mod.getCachedJockeysWithHorses({ country: 'JP' });
    expect(listJockeysWithHorsesMock).toHaveBeenCalledTimes(1);
    expect(fetchCacheStore.size).toBe(1);
  });

  it('writes 0 cache entries for 60 non-existent slugs and returns null', async () => {
    const mod = await import('./page-data');
    for (let i = 0; i < 60; i += 1) {
      const slug = `missing-slug-${i}`;
      expect(await mod.getCachedRaceDay(slug)).toBeNull();
      expect(await mod.getCachedVenue(slug)).toBeNull();
      expect(await mod.getCachedHorse(slug)).toBeNull();
      expect(await mod.getCachedJockey(slug)).toBeNull();
    }
    expect(fetchCacheStore.size).toBe(0);
  });

  it('does not grow cache for 60 bogus region values', async () => {
    const mod = await import('./page-data');
    for (let i = 0; i < 60; i += 1) {
      const result = await mod.getCachedRaces({ region: `FakeRegion-${i}`, page: 1 });
      expect(result.total).toBe(0);
    }
    // Only the finite venue list used to validate canonical regions may be cached.
    expect(fetchCacheStore.size).toBeLessThanOrEqual(1);
  });

  it('clamps 60 out-of-range page numbers to the real last page with at most 2 race cache entries', async () => {
    const mod = await import('./page-data');
    for (let i = 0; i < 60; i += 1) {
      const result = await mod.getCachedRaces({ page: 99900 + i });
      expect(result.page).toBe(37);
    }
    expect(fetchCacheStore.size).toBeLessThanOrEqual(2);
  });

  it('normalizes invalid filter values into a single finite cache key', async () => {
    const mod = await import('./page-data');
    await mod.getCachedRaces({ page: 1 });
    await mod.getCachedRaces({
      country: 'XX' as 'US',
      month: 13,
      grade: 'G9' as 'G1',
      surface: 'sand' as 'dirt',
      page: -5,
    });
    expect(fetchCacheStore.size).toBe(1);
  });
});
