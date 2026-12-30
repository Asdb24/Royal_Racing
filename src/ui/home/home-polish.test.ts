import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { raceDays, raceSeries, races, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import type { FeaturedRaceDay } from '@/modules/race-days';

vi.mock('@/i18n/navigation', () => ({ Link: () => null }));

import { buildStageDays } from './build-home-models';
import { resolveSaleCopyKeys } from './sale-copy';
import { pickCurrentSeasonSummary, queryCurrentSeasonSummary } from './season-summary';

describe('sale state copy', () => {
  it('shows See race day and not-open note when canSell is false', () => {
    expect(resolveSaleCopyKeys(false)).toEqual({
      ctaKey: 'seeRaceDay',
      showSalesNotOpen: true,
    });
  });

  it('shows Choose seats and hides not-open note when canSell is true', () => {
    expect(resolveSaleCopyKeys(true)).toEqual({
      ctaKey: 'chooseSeats',
      showSalesNotOpen: false,
    });
  });

  it('contains no internal portfolio demo copy in home messages', () => {
    const banned = [/portfolio\s*demo/i, /ポートフォリオ/, /bản\s*demo\s*portfolio/i];
    for (const locale of ['en', 'ja', 'vi'] as const) {
      const file = path.resolve(process.cwd(), 'messages', locale, 'home.json');
      const raw = readFileSync(file, 'utf8');
      for (const re of banned) {
        expect(re.test(raw), `${locale}/home.json matched ${re}`).toBe(false);
      }
    }
  });
});

describe('current season summary', () => {
  it('picks only the current season count instead of summing future projected seasons', () => {
    const summary = pickCurrentSeasonSummary([
      { season: 2028, count: 865 },
      { season: 2027, count: 866 },
    ]);
    expect(summary).toEqual({ seasonYear: 2027, raceCount: 866 });
  });

  it('skips empty seasons and returns null when empty', () => {
    expect(pickCurrentSeasonSummary([{ season: 2026, count: 0 }, { season: 2027, count: 866 }])).toEqual({
      seasonYear: 2027,
      raceCount: 866,
    });
    expect(pickCurrentSeasonSummary([])).toBeNull();
  });

  it('L2: compares race dates against venue timezone instead of server CURRENT_DATE', async () => {
    const db = await createTestDb();
    const [tokyo, ny] = await db.insert(venues).values([
      {
        slug: 'tokyo', nameEn: 'Tokyo', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
        lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left', disciplines: ['gallop'],
        organiser: 'JRA', status: 'active', sourceUrl: 'https://example.com/tokyo',
      },
      {
        slug: 'ny', nameEn: 'Belmont', country: 'US', region: 'New York', timezone: 'America/New_York',
        lat: 40.71, lng: -73.72, surface: ['dirt'], direction: 'left', disciplines: ['gallop'],
        organiser: 'US', status: 'active', sourceUrl: 'https://example.com/ny',
      },
    ]).returning();
    const [tDay, nDay] = await db.insert(raceDays).values([
      { slug: 'tokyo-2027-05-01', venueId: tokyo!.id, onDate: '2027-05-01', firstRaceAt: new Date('2027-05-01T01:00:00Z'), status: 'on_sale', dateStatus: 'confirmed' },
      { slug: 'ny-2027-05-01', venueId: ny!.id, onDate: '2027-05-01', firstRaceAt: new Date('2027-05-01T21:00:00Z'), status: 'on_sale', dateStatus: 'confirmed' },
    ]).returning();
    const [s1, s2] = await db.insert(raceSeries).values([
      { slug: 'tokyo-r', nameEn: 'Tokyo R' },
      { slug: 'ny-r', nameEn: 'NY R' },
    ]).returning();
    await db.insert(races).values([
      { seriesId: s1!.id, raceDayId: tDay!.id, season: 2027, surface: 'turf', distanceM: 2000, sourceGroup: 'jra-graded', sourceUrl: 'https://example.com/r1' },
      { seriesId: s2!.id, raceDayId: nDay!.id, season: 2027, surface: 'dirt', distanceM: 2000, sourceGroup: 'us-graded', sourceUrl: 'https://example.com/r2' },
    ]);

    // 2027-05-01T20:00:00Z = 2027-05-02 05:00 JST (Tokyo passed), 2027-05-01 16:00 EDT (NY still upcoming)
    const summary = await queryCurrentSeasonSummary(db, { now: new Date('2027-05-01T20:00:00Z') });
    expect(summary).toEqual({ seasonYear: 2027, raceCount: 1 });
  });
});

const STAGE_LABELS = {
  names: { bend: 'Bend', main: 'Main', finish: 'Finish', standing: 'Standing' },
  details: { bend: 'd', main: 'd', finish: 'd', standing: 'd' },
  fromPrice: (p: string) => `From ${p}`,
};

function makeFeaturedDay(overrides: Partial<FeaturedRaceDay> = {}): FeaturedRaceDay {
  return {
    raceSlug: 'tokyo-yushun',
    raceNameEn: 'Tokyo Yushun',
    raceNameJa: '東京優駿',
    grade: 'G1',
    localGrade: null,
    discipline: 'gallop',
    surface: 'turf',
    distanceM: 2400,
    dateStatus: 'confirmed',
    raceDaySlug: 'tokyo-2027-05-30',
    onDate: '2027-05-30',
    firstRaceAt: new Date('2027-05-30T06:40:00Z'),
    timeEstimated: false,
    raceDayDateStatus: 'confirmed',
    status: 'closed',
    venue: {
      slug: 'tokyo',
      nameEn: 'Tokyo Racecourse',
      nameJa: '東京競馬場',
      country: 'JP',
      region: 'Tokyo',
      timezone: 'Asia/Tokyo',
      surface: ['turf', 'dirt'],
      direction: 'left',
      status: 'active',
    },
    stands: [
      { standId: 1, code: 'main', kind: 'reserved', capacity: 100, covered: true, trackView: 'finish', priceMinor: 5000, currency: 'JPY' },
    ],
    ...overrides,
  } as FeaturedRaceDay;
}

describe('M2: buildStageDays price visibility', () => {
  it('hides fromPriceText when resolveRaceDaySaleState disallows reference prices', () => {
    const sampleDay = makeFeaturedDay();
    const futureNow = new Date('2027-05-01T00:00:00Z');
    const pastNow = new Date('2027-06-01T00:00:00Z');
    const [closedView] = buildStageDays([sampleDay], 'en', STAGE_LABELS, {}, futureNow);
    expect(closedView?.fromPriceText).toBeNull();
    expect(closedView?.stands[0]?.priceText).toBeNull();

    const [pastOpenView] = buildStageDays([{ ...sampleDay, status: 'on_sale' }], 'en', STAGE_LABELS, {}, pastNow);
    expect(pastOpenView?.fromPriceText).toBeNull();
    expect(pastOpenView?.stands[0]?.priceText).toBeNull();

    const [openView] = buildStageDays([{ ...sampleDay, status: 'on_sale' }], 'en', STAGE_LABELS, {}, futureNow);
    expect(openView?.fromPriceText).toBe('From ¥5,000');
    expect(openView?.stands[0]?.priceText).toBe('¥5,000');
  });

  it('separates day-level isTentative from race-level isRaceTentative', () => {
    const baseDay = makeFeaturedDay({ status: 'on_sale', dateStatus: 'tentative', raceDayDateStatus: 'confirmed', stands: [] });
    const now = new Date('2027-05-01T00:00:00Z');
    const [mixed] = buildStageDays([baseDay], 'en', STAGE_LABELS, {}, now);
    expect(mixed?.isTentative).toBe(false);
    expect(mixed?.isRaceTentative).toBe(true);

    const [both] = buildStageDays([{ ...baseDay, raceDayDateStatus: 'tentative' }], 'en', STAGE_LABELS, {}, now);
    expect(both?.isTentative).toBe(true);
    expect(both?.isRaceTentative).toBe(true);
  });
});
