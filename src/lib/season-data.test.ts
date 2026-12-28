import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { createTestDb } from '@/db/testing';
import { countSeasonRaces } from '@/importer/data-test-fixtures';
import { importAll } from '@/importer/plan';
import { listRaces } from '@/modules/race-days';
import {
  queryAvailableSeasons,
  queryBiggestRaceDays,
  queryDayMinPrices,
  queryFilteredVenueCounts,
  querySeasonRaces,
  resolveDefaultSeason,
} from './season-data';
import { parseSeasonSearchParams } from './season-params';

const DATA_DIR = path.resolve(import.meta.dirname, '../../data');
const RACES_2027 = countSeasonRaces(DATA_DIR, 2027);
let db: Db;

beforeAll(async () => {
  db = await createTestDb();
  const report = await importAll(db, DATA_DIR, { write: true });
  expect(report.ok).toBe(true);
}, 30_000);

describe('season-data venue counts and normalized queries', () => {
  it('matches venue race counts with active country, month, and grade filters', async () => {
    const now = new Date('2027-01-01T00:00:00Z');
    const allCounts = await queryFilteredVenueCounts(db, { page: 1 }, { now });
    expect(allCounts.reduce((acc, row) => acc + row.raceCount, 0)).toBe(RACES_2027);
    const jpMayG1 = await queryFilteredVenueCounts(db, { country: 'JP', month: 5, grade: 'G1', page: 1 }, { now });
    expect(jpMayG1.find((row) => row.slug === 'tokyo')?.raceCount).toBeGreaterThanOrEqual(1);
    expect(jpMayG1.every((row) => row.raceCount > 0)).toBe(true);
  });

  it('finds Tokyo Yushun from half-width katakana and handles wildcards/quotes safely', async () => {
    const now = new Date('2027-01-01T00:00:00Z');
    const jp = await listRaces(db, { q: parseSeasonSearchParams({ q: 'ﾀﾞｰﾋﾞｰ' }).q, page: 1 }, { now });
    expect(jp.items.map((r) => r.slug)).toContain('tokyo-yushun');
    for (const raw of ['%', '_', 'a'.repeat(5000)]) {
      expect((await listRaces(db, { q: parseSeasonSearchParams({ q: raw }).q, page: 1 }, { now })).total).toBe(0);
    }
    for (const quote of ["'", '"']) {
      const res = await listRaces(db, { q: parseSeasonSearchParams({ q: quote }).q, page: 1 }, { now });
      expect(res.total).toBeGreaterThan(0);
      expect(res.items.every((r) => r.nameEn.includes(quote) || (r.nameJa ?? '').includes(quote))).toBe(true);
    }
  });

  it('includes past races only when view=all or month is set', async () => {
    const midYear = new Date('2027-06-01T00:00:00Z');
    const upcomingTotal = (await queryFilteredVenueCounts(db, { page: 1 }, { now: midYear })).reduce((a, r) => a + r.raceCount, 0);
    const fullTotal = (await queryFilteredVenueCounts(db, { view: 'all', page: 1 }, { now: midYear })).reduce((a, r) => a + r.raceCount, 0);
    expect(upcomingTotal).toBeLessThan(fullTotal);
    expect(fullTotal).toBe(RACES_2027);
  });
});

describe('season separation and biggest race days', () => {
  it('separates seasons, resolves default upcoming season, and distinguishes Upcoming vs All dates', async () => {
    const midYear = new Date('2027-06-01T00:00:00Z');
    const seasons = await queryAvailableSeasons(db, { now: midYear });
    expect(seasons[0]?.season).toBe(2027);
    expect(resolveDefaultSeason(seasons, midYear)).toBe(2027);

    const upcoming = await querySeasonRaces(db, { page: 1 }, 2027, { now: midYear });
    const allDates = await querySeasonRaces(db, { view: 'all', page: 1 }, 2027, { now: midYear });
    expect(allDates.total).toBe(RACES_2027);
    expect(upcoming.total).toBeLessThan(allDates.total);
    expect(upcoming.items.every((item) => item.season === 2027)).toBe(true);
    expect(allDates.items.every((item) => item.season === 2027)).toBe(true);
    expect((allDates.items[0]?.onDate ?? '') < '2027-06-01').toBe(true);
  });

  it('ranks up to 5 biggest upcoming race days with country balance, date ranges, and min stand price', async () => {
    const biggest = await queryBiggestRaceDays(db, 2027, { now: new Date('2027-01-01T00:00:00Z'), limit: 5 });
    expect(biggest).toHaveLength(5);
    expect(biggest.every((d) => d.g1Count >= 1)).toBe(true);
    expect(biggest.filter((d) => d.country === 'US').length).toBeGreaterThanOrEqual(2);
    expect(biggest.filter((d) => d.country === 'JP').length).toBeGreaterThanOrEqual(2);
    const dates = biggest.map((d) => d.onDate);
    expect(dates).toEqual([...dates].sort());
    expect(biggest[0]!.headlineRace.nameEn.length).toBeGreaterThan(0);
    expect(biggest[0]!.minPrice?.priceMinor).toBeGreaterThan(0);
    expect(Object.keys(await queryDayMinPrices(db, biggest.map((d) => d.raceDaySlug))).length).toBe(5);
  });
});
