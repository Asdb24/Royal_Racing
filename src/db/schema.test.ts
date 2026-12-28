import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from './client';
import { raceDayStands, races, stands, venues } from './schema';
import { insertSampleDay, seedSchemaBase } from './schema-test-fixtures';
import { createTestDb } from './testing';

let db: Db;
let venueId: number;
let seriesId: number;
let standId: number;

beforeEach(async () => {
  db = await createTestDb();
  const base = await seedSchemaBase(db);
  venueId = base.venueId;
  seriesId = base.seriesId;
  standId = base.standId;
});

describe('content schema tables', () => {
  it('creates all 13 content tables', async () => {
    const result = await db.execute(sql`
      select tablename
      from pg_tables
      where schemaname = 'public'
      order by tablename
    `);
    const names = (result as unknown as { rows: Array<{ tablename: string }> }).rows.map(
      (r) => r.tablename,
    );
    expect(names).toEqual(
      expect.arrayContaining([
        'horse_jockeys',
        'horse_titles',
        'horses',
        'imports',
        'jockeys',
        'race_day_stands',
        'race_days',
        'race_series',
        'races',
        'stands',
        'venue_event_horses',
        'venue_events',
        'venues',
      ]),
    );
  });
});

describe('content schema race constraints', () => {
  it('enforces one race day per venue and date', async () => {
    await insertSampleDay(db, venueId, '2027-05-30', 'tokyo-2027-05-30');
    await expect(insertSampleDay(db, venueId, '2027-05-30', 'tokyo-2027-05-30-dup')).rejects.toThrow();
  });

  it('enforces one race per series and season', async () => {
    const day1 = await insertSampleDay(db, venueId, '2027-05-30');
    const day2 = await insertSampleDay(db, venueId, '2027-05-31');
    await db.insert(races).values({
      seriesId,
      raceDayId: day1.id,
      season: 2027,
      grade: 'G1',
      obstacle: false,
      distanceM: 2400,
      surface: 'turf',
      sourceGroup: 'jra-graded',
      sourceUrl: 'https://jra.jp/datafile/seiseki/replay/2027/jyusyo.html',
    });
    await expect(
      db.insert(races).values({
        seriesId,
        raceDayId: day2.id,
        season: 2027,
        grade: 'G1',
        obstacle: false,
        distanceM: 2400,
        surface: 'turf',
        sourceGroup: 'jra-graded',
        sourceUrl: 'https://jra.jp/datafile/seiseki/replay/2027/jyusyo.html',
      }),
    ).rejects.toThrow();
  });
});

describe('content schema stand capacity and price', () => {
  it('enforces positive capacity and priceMinor', async () => {
    await expect(
      db.insert(stands).values({
        venueId,
        code: 'bend',
        kind: 'reserved',
        capacity: 0,
        covered: false,
        trackView: 'bend',
      }),
    ).rejects.toThrow();

    const day = await insertSampleDay(db, venueId, '2027-05-30');
    await expect(
      db.insert(raceDayStands).values({
        raceDayId: day.id,
        standId,
        venueId,
        priceMinor: 0,
        currency: 'JPY',
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(raceDayStands).values({
        raceDayId: day.id,
        standId,
        venueId,
        priceMinor: -100,
        currency: 'JPY',
      }),
    ).rejects.toThrow();
  });
});

describe('content schema surfaces', () => {
  it('supports venue surface arrays and rejects empty arrays', async () => {
    const [multi] = await db
      .insert(venues)
      .values({
        slug: 'multi-surface',
        nameEn: 'Multi Surface Park',
        country: 'US',
        region: 'California',
        timezone: 'America/Los_Angeles',
        lat: 34.1397,
        lng: -118.0439,
        surface: ['dirt', 'turf', 'synthetic'],
        direction: 'left',
        discipline: 'gallop',
        organiser: 'US',
        status: 'active',
        sourceUrl: 'https://example.com/multi',
      })
      .returning();
    expect(multi!.surface).toEqual(['dirt', 'turf', 'synthetic']);

    await expect(
      db.insert(venues).values({
        slug: 'empty-surface',
        nameEn: 'Empty Surface Park',
        country: 'US',
        region: 'California',
        timezone: 'America/Los_Angeles',
        lat: 34.1397,
        lng: -118.0439,
        surface: [],
        direction: 'left',
        discipline: 'gallop',
        organiser: 'US',
        status: 'active',
        sourceUrl: 'https://example.com/empty',
      }),
    ).rejects.toThrow();
  });
});

describe('content schema synthetic race and urls', () => {
  it('accepts synthetic surface on races and rejects invalid sourceUrls', async () => {
    const day = await insertSampleDay(db, venueId, '2027-06-12');
    const [race] = await db
      .insert(races)
      .values({
        seriesId,
        raceDayId: day.id,
        season: 2027,
        grade: 'G3',
        obstacle: false,
        distanceM: 1800,
        surface: 'synthetic',
        sourceGroup: 'us-graded',
        sourceUrl: 'https://example.com/synthetic-race',
      })
      .returning();
    expect(race!.surface).toBe('synthetic');

    await expect(
      db.insert(venues).values({
        slug: 'bad-venue',
        nameEn: 'Bad',
        country: 'JP',
        region: 'Tokyo',
        timezone: 'Asia/Tokyo',
        lat: 35,
        lng: 139,
        surface: ['turf'],
        direction: 'left',
        discipline: 'gallop',
        organiser: 'JRA',
        status: 'active',
        sourceUrl: 'not-a-url',
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(races).values({
        seriesId,
        raceDayId: day.id,
        season: 2028,
        grade: 'G1',
        obstacle: false,
        distanceM: 2400,
        surface: 'turf',
        sourceGroup: 'jra-graded',
        sourceUrl: '',
      }),
    ).rejects.toThrow();
  });
});
