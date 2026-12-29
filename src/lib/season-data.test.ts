import path from 'node:path';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays, raceDayStands, raceSeries, races, stands, venues } from '@/db/schema';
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
});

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

describe('H2, M2, M3 season-data fixes', () => {
  it('H2: excludes draft race days from queryFilteredVenueCounts and queryDayMinPrices and guards NaN page', async () => {
    const now = new Date('2027-01-01T00:00:00Z');
    const [draftVenue] = await db.insert(venues).values({
      slug: 'draft-only-venue', nameEn: 'Draft Venue', nameJa: null, country: 'US', region: 'Texas',
      timezone: 'America/Chicago', lat: 30, lng: -95, surface: ['dirt'], direction: 'left',
      disciplines: ['gallop'], organiser: 'US', status: 'active', circumferenceM: 1609,
      sourceUrl: 'https://example.com/draft-venue',
    }).returning();
    const [draftDay] = await db.insert(raceDays).values({
      slug: 'draft-only-venue-2027-07-04', venueId: draftVenue!.id, onDate: '2027-07-04',
      firstRaceAt: new Date('2027-07-04T18:00:00Z'), timeEstimated: true, status: 'draft', dateStatus: 'confirmed',
    }).returning();
    const [draftStand] = await db.insert(stands).values({
      venueId: draftVenue!.id, code: 'main', kind: 'reserved', capacity: 100, covered: true, trackView: 'finish',
    }).returning();
    await db.insert(raceDayStands).values({
      raceDayId: draftDay!.id, standId: draftStand!.id, venueId: draftVenue!.id, priceMinor: 100, currency: 'USD',
    });
    const [series] = await db.insert(raceSeries).values({ slug: 'draft-only-race', nameEn: 'Draft Only Race' }).returning();
    await db.insert(races).values({
      seriesId: series!.id, raceDayId: draftDay!.id, season: 2027, grade: 'G1', surface: 'dirt',
      distanceM: 2000, sourceGroup: 'us-graded', sourceUrl: 'https://example.com/draft-race',
    });

    const counts = await queryFilteredVenueCounts(db, { page: 1 }, { now });
    expect(counts.some((r) => r.slug === 'draft-only-venue')).toBe(false);
    const prices = await queryDayMinPrices(db, ['draft-only-venue-2027-07-04']);
    expect(prices['draft-only-venue-2027-07-04']).toBeUndefined();
    const nanPage = await querySeasonRaces(db, { page: Number.NaN }, 2027, { now });
    expect(nanPage.page).toBe(1);

    await db.delete(races).where(eq(races.seriesId, series!.id));
    await db.delete(raceSeries).where(eq(raceSeries.id, series!.id));
    await db.delete(raceDays).where(eq(raceDays.id, draftDay!.id));
    await db.delete(stands).where(eq(stands.id, draftStand!.id));
    await db.delete(venues).where(eq(venues.id, draftVenue!.id));
  });
});

describe('M2 and M3 season-data fixes', () => {
  it('M2: excludes closed/suspended venues and closed/finished days from queryBiggestRaceDays', async () => {
    const now = new Date('2027-01-01T00:00:00Z');
    const [closedVenue] = await db.insert(venues).values({
      slug: 'closed-g1-venue', nameEn: 'Closed G1 Venue', nameJa: null, country: 'US', region: 'Ohio',
      timezone: 'America/New_York', lat: 40, lng: -83, surface: ['dirt'], direction: 'left',
      disciplines: ['gallop'], organiser: 'US', status: 'closed', circumferenceM: 1609,
      sourceUrl: 'https://example.com/closed-g1',
    }).returning();
    const [closedDay] = await db.insert(raceDays).values({
      slug: 'closed-g1-venue-2027-05-01', venueId: closedVenue!.id, onDate: '2027-05-01',
      firstRaceAt: new Date('2027-05-01T18:00:00Z'), timeEstimated: true, status: 'on_sale', dateStatus: 'confirmed',
    }).returning();
    const [series] = await db.insert(raceSeries).values({ slug: 'closed-venue-g1', nameEn: 'Closed Venue G1' }).returning();
    await db.insert(races).values({
      seriesId: series!.id, raceDayId: closedDay!.id, season: 2027, grade: 'G1', surface: 'dirt',
      distanceM: 2000, sourceGroup: 'us-graded', sourceUrl: 'https://example.com/closed-g1-race',
    });
    const [tokyo] = await db.select().from(venues).where(eq(venues.slug, 'tokyo'));
    const [finishedDay] = await db.insert(raceDays).values({
      slug: 'tokyo-2027-12-29', venueId: tokyo!.id, onDate: '2027-12-29',
      firstRaceAt: new Date('2027-12-29T01:00:00Z'), timeEstimated: true, status: 'finished', dateStatus: 'confirmed',
    }).returning();
    const [finSeries] = await db.insert(raceSeries).values({ slug: 'finished-g1', nameEn: 'Finished G1' }).returning();
    await db.insert(races).values({
      seriesId: finSeries!.id, raceDayId: finishedDay!.id, season: 2027, grade: 'G1', surface: 'turf',
      distanceM: 2000, sourceGroup: 'jra-graded', sourceUrl: 'https://example.com/fin-g1',
    });

    const biggest = await queryBiggestRaceDays(db, 2027, { now, limit: 20 });
    expect(biggest.some((d) => d.venueSlug === 'closed-g1-venue')).toBe(false);
    expect(biggest.some((d) => d.raceDaySlug === 'tokyo-2027-12-29')).toBe(false);

    await db.delete(races).where(eq(races.seriesId, finSeries!.id));
    await db.delete(raceSeries).where(eq(raceSeries.id, finSeries!.id));
    await db.delete(raceDays).where(eq(raceDays.id, finishedDay!.id));
    await db.delete(races).where(eq(races.seriesId, series!.id));
    await db.delete(raceSeries).where(eq(raceSeries.id, series!.id));
    await db.delete(raceDays).where(eq(raceDays.id, closedDay!.id));
    await db.delete(venues).where(eq(venues.id, closedVenue!.id));
  });

  it('M3: returns the lowest price with the venue currency in queryDayMinPrices', async () => {
    const [tokyo] = await db.select().from(venues).where(eq(venues.slug, 'tokyo'));
    const [day] = await db.insert(raceDays).values({
      slug: 'tokyo-2027-12-31', venueId: tokyo!.id, onDate: '2027-12-31',
      firstRaceAt: new Date('2027-12-31T01:00:00Z'), timeEstimated: true, status: 'on_sale', dateStatus: 'confirmed',
    }).returning();
    const venueStands = await db.select().from(stands).where(eq(stands.venueId, tokyo!.id));
    await db.insert(raceDayStands).values([
      { raceDayId: day!.id, standId: venueStands[0]!.id, venueId: tokyo!.id, priceMinor: 5000, currency: 'JPY' },
      { raceDayId: day!.id, standId: venueStands[1]!.id, venueId: tokyo!.id, priceMinor: 1000, currency: 'JPY' },
    ]);
    const prices = await queryDayMinPrices(db, ['tokyo-2027-12-31']);
    expect(prices['tokyo-2027-12-31']).toEqual({ priceMinor: 1000, currency: 'JPY' });
    await db.delete(raceDays).where(eq(raceDays.id, day!.id));
  });
});
