import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays, raceSeries, races, venues } from '@/db/schema';
import { normalizeSearchText } from '@/db/text';
import { createTestDb } from '@/db/testing';
import { importAll } from '@/importer/plan';
import {
  getRaceDay,
  listFeaturedRaceDays,
  listRaces,
  parseSeasonFilters,
} from './index';

const DATA_DIR = path.resolve(import.meta.dirname, '../../../data');

let db: Db;
let tmpDir: string;

beforeAll(async () => {
  db = await createTestDb();
  const report = await importAll(db, DATA_DIR, { write: true });
  expect(report.ok).toBe(true);
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-qfix-'));
}, 30_000);

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('item 2: NFKC and whitespace normalization in race search', () => {
  it('normalizes full-width ASCII, half-width katakana, and whitespace consistently', () => {
    expect(normalizeSearchText('　ＮＨＫ　　マイル　')).toBe('NHK マイル');
    expect(normalizeSearchText('ﾌｪｱﾘｰ')).toBe('フェアリー');
    expect(normalizeSearchText('ﾀﾞｰﾋﾞｰ')).toBe('ダービー');
    expect(normalizeSearchText('Tokyo\t　Yushun')).toBe('Tokyo Yushun');
    expect(normalizeSearchText('天皇賞（春）')).toBe('天皇賞(春)');
    expect(normalizeSearchText('  ２歳  ')).toBe('2歳');
  });

  it('normalizes q and region inside parseSeasonFilters', () => {
    expect(parseSeasonFilters({ q: '　ＮＨＫ　　マイル　', region: '　New\t　York　' })).toEqual({
      q: 'NHK マイル',
      region: 'New York',
      page: 1,
      when: 'upcoming',
    });
    expect(parseSeasonFilters({ q: '　  \t ' })).toEqual({ page: 1, when: 'upcoming' });
  });

  it('strips null bytes and avoids splitting surrogate pairs when truncating', async () => {
    expect(normalizeSearchText('Tokyo\u0000Yushun')).toBe('TokyoYushun');
    expect(normalizeSearchText('Tokyo\u0000 Yushun')).toBe('Tokyo Yushun');

    const truncated = parseSeasonFilters({ q: `${'a'.repeat(99)}🏇` }).q!;
    expect(Array.from(truncated)).toHaveLength(100);
    expect(truncated.endsWith('🏇')).toBe(true);
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(truncated)).toBe(false);

    const now = new Date('2027-01-01T00:00:00Z');
    const nulQ = await listRaces(db, { q: 'Tokyo\u0000 Yushun', page: 1 }, { now });
    expect(nulQ.items.map((r) => r.slug)).toContain('tokyo-yushun');
    const nulRegion = await listRaces(db, parseSeasonFilters({ region: 'Tok\u0000yo' }), { now });
    expect(nulRegion.total).toBeGreaterThan(0);
  });

  it.each([
    ['ＮＨＫ', 'nhk-mile-cup'],
    ['２歳', 'jbc-nisai-yushun'],
    ['ＪＢＣ', 'jbc-classic'],
    ['ＣＢＣ', 'cbc-sho'],
    ['ＢＳＮ', 'bsn-sho'],
    ['ＲＡＤＩＯ', 'radio-nikkei-sho'],
    ['ﾌｪｱﾘｰ', 'fairy-stakes'],
    ['ﾀﾞｰﾋﾞｰ', 'tokyo-yushun'],
    ['　NHK　', 'nhk-mile-cup'],
    ['Tokyo　Yushun', 'tokyo-yushun'],
    ['天皇賞（春）', 'tenno-sho-spring'],
    ['天皇賞(春)', 'tenno-sho-spring'],
  ])('matches query %s to %s', async (q, expectedSlug) => {
    const res = await listRaces(db, { q, page: 1 }, { now: new Date('2027-01-01T00:00:00Z') });
    expect(res.items.map((r) => r.slug)).toContain(expectedSlug);
  });
});

describe('item 7: draft and cancelled race day visibility', () => {
  it('never returns draft race days in any public race-days query', async () => {
    const now = new Date('2027-01-01T00:00:00Z');
    await db
      .update(raceDays)
      .set({ status: 'draft' })
      .where(eq(raceDays.slug, 'churchill-downs-2027-05-01'));
    try {
      const list = await listRaces(db, { q: 'kentucky derby', page: 1 }, { now });
      expect(list.items.some((r) => r.slug === 'kentucky-derby')).toBe(false);

      const featured = await listFeaturedRaceDays(db, { now });
      expect(featured.some((f) => f.raceSlug === 'kentucky-derby')).toBe(false);

      expect(await getRaceDay(db, 'churchill-downs-2027-05-01')).toBeNull();
    } finally {
      await db
        .update(raceDays)
        .set({ status: 'on_sale' })
        .where(eq(raceDays.slug, 'churchill-downs-2027-05-01'));
    }
  });

  it('hides cancelled race days from featured, keeps them with status in list and detail', async () => {
    const now = new Date('2027-01-01T00:00:00Z');
    await db
      .update(raceDays)
      .set({ status: 'cancelled' })
      .where(eq(raceDays.slug, 'churchill-downs-2027-05-01'));
    try {
      const featured = await listFeaturedRaceDays(db, { now });
      expect(featured.some((f) => f.raceSlug === 'kentucky-derby')).toBe(false);

      const list = await listRaces(db, { q: 'kentucky derby', page: 1 }, { now });
      const derby = list.items.find((r) => r.slug === 'kentucky-derby');
      expect(derby).toBeDefined();
      expect(derby?.status).toBe('cancelled');

      const detail = await getRaceDay(db, 'churchill-downs-2027-05-01');
      expect(detail?.status).toBe('cancelled');
    } finally {
      await db
        .update(raceDays)
        .set({ status: 'on_sale' })
        .where(eq(raceDays.slug, 'churchill-downs-2027-05-01'));
    }
  });
});

describe('item 14: month filter respects upcoming date in venue timezone', () => {
  it('filters out past races even when month is specified', async () => {
    const afterAll2027 = new Date('2029-01-01T00:00:00Z');
    const may2029 = await listRaces(db, { month: 5, page: 1 }, { now: afterAll2027 });
    expect(may2029.total).toBe(0);

    // 2027-05-01T20:00:00Z is 2027-05-02 05:00 JST (May 1 Tokyo already passed)
    // and 2027-05-01 16:00 EDT (Derby day still today in Louisville)
    const now = new Date('2027-05-01T20:00:00Z');
    const keio = await listRaces(db, { month: 5, q: 'keio hai spring cup', page: 1 }, { now });
    expect(keio.total).toBe(0);

    const derby = await listRaces(db, { month: 5, q: 'kentucky derby', page: 1 }, { now });
    expect(derby.items.map((r) => r.slug)).toContain('kentucky-derby');
  });
});

async function seedTieRaces() {
  const [tokyo] = await db.select().from(venues).where(eq(venues.slug, 'tokyo'));
  const [day] = await db
    .insert(raceDays)
    .values({
      slug: 'tokyo-2027-12-30',
      venueId: tokyo!.id,
      onDate: '2027-12-30',
      firstRaceAt: new Date('2027-12-30T01:00:00Z'),
      timeEstimated: true,
      status: 'on_sale',
      dateStatus: 'confirmed',
    })
    .returning();
  const [sa] = await db
    .insert(raceSeries)
    .values({ slug: 'tie-race-a', nameEn: 'Tie Race', nameJa: null })
    .returning();
  const [sb] = await db
    .insert(raceSeries)
    .values({ slug: 'tie-race-b', nameEn: 'Tie Race', nameJa: null })
    .returning();
  await db.insert(races).values([
    {
      seriesId: sb!.id,
      raceDayId: day!.id,
      season: 2027,
      grade: 'L',
      obstacle: false,
      distanceM: 1600,
      surface: 'turf',
      sourceGroup: 'jra-listed',
      sourceUrl: 'https://example.com/b',
    },
    {
      seriesId: sa!.id,
      raceDayId: day!.id,
      season: 2027,
      grade: 'L',
      obstacle: false,
      distanceM: 1600,
      surface: 'turf',
      sourceGroup: 'jra-listed',
      sourceUrl: 'https://example.com/a',
    },
  ]);
  return day!.id;
}

describe('item 18: deterministic tie-breaker in listRaces', () => {
  it('breaks ties by series slug and race id consistently', async () => {
    const dayId = await seedTieRaces();
    try {
      const res = await listRaces(
        db,
        { q: 'Tie Race', page: 1 },
        { now: new Date('2027-01-01T00:00:00Z') },
      );
      expect(res.items.map((r) => r.slug)).toEqual(['tie-race-a', 'tie-race-b']);
    } finally {
      await db.delete(races).where(eq(races.raceDayId, dayId));
      await db.delete(raceSeries).where(eq(raceSeries.slug, 'tie-race-a'));
      await db.delete(raceSeries).where(eq(raceSeries.slug, 'tie-race-b'));
      await db.delete(raceDays).where(eq(raceDays.id, dayId));
    }
  });
});
