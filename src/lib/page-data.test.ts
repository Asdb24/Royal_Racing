import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: string[] = [];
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
        const raw = await fn(...args);
        // Simulate Next.js JSON cache serialization round-trip.
        return JSON.parse(JSON.stringify(raw)) as unknown;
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
const listRacesMock = vi.fn(async () => ({ items: [], total: 0, page: 1, pages: 1 }));
const getRaceDayMock = vi.fn(async () => null);
vi.mock('@/modules/race-days', () => ({
  listFeaturedRaceDays: listFeaturedRaceDaysMock,
  listRaces: listRacesMock,
  getRaceDay: getRaceDayMock,
}));

const listVenuesMock = vi.fn(async () => []);
const getVenueMock = vi.fn(async () => null);
const listHorsesMock = vi.fn(async () => []);
const getHorseMock = vi.fn(async () => null);
const listJockeysMock = vi.fn(async () => []);
const getJockeyMock = vi.fn(async () => null);
vi.mock('@/modules/catalog', () => ({
  listVenues: listVenuesMock,
  getVenue: getVenueMock,
  listHorses: listHorsesMock,
  getHorse: getHorseMock,
  listJockeys: listJockeysMock,
  getJockey: getJockeyMock,
}));

describe('page-data', () => {
  beforeEach(() => {
    calls.length = 0;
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
    vi.resetModules();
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
});
