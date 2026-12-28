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
        disciplines: ['gallop'],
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
        disciplines: ['gallop'],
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
        disciplines: ['gallop'],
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

describe('content schema venue disciplines', () => {
  it('stores ordered disciplines array and keeps generated primary discipline in sync', async () => {
    const [dual] = await db
      .insert(venues)
      .values({
        slug: 'dual-gh',
        nameEn: 'Dual GH',
        country: 'US',
        region: 'New Jersey',
        timezone: 'America/New_York',
        lat: 40.8175,
        lng: -74.0725,
        surface: ['dirt', 'turf'],
        direction: 'left',
        disciplines: ['gallop', 'harness'],
        organiser: 'US',
        status: 'active',
        sourceUrl: 'https://example.com/dual-gh',
      })
      .returning();
    expect(dual!.disciplines).toEqual(['gallop', 'harness']);
    expect(dual!.discipline).toBe('gallop');

    const [harnessFirst] = await db
      .insert(venues)
      .values({
        slug: 'dual-hg',
        nameEn: 'Dual HG',
        country: 'US',
        region: 'New Jersey',
        timezone: 'America/New_York',
        lat: 40.8175,
        lng: -74.0725,
        surface: ['dirt'],
        direction: 'left',
        disciplines: ['harness', 'gallop'],
        organiser: 'US',
        status: 'active',
        sourceUrl: 'https://example.com/dual-hg',
      })
      .returning();
    expect(harnessFirst!.disciplines).toEqual(['harness', 'gallop']);
    expect(harnessFirst!.discipline).toBe('harness');

    const [updated] = await db
      .update(venues)
      .set({ disciplines: ['harness', 'gallop'] })
      .where(sql`${venues.id} = ${dual!.id}`)
      .returning();
    expect(updated!.disciplines).toEqual(['harness', 'gallop']);
    expect(updated!.discipline).toBe('harness');
  });
});

describe('content schema venue disciplines constraints', () => {
  it('rejects empty, duplicate, NULL-element disciplines and direct writes to generated discipline', async () => {
    await expect(
      db.insert(venues).values({
        slug: 'empty-disc',
        nameEn: 'Empty Disc',
        country: 'US',
        region: 'Kentucky',
        timezone: 'America/New_York',
        lat: 38,
        lng: -84,
        surface: ['dirt'],
        direction: 'left',
        disciplines: [],
        organiser: 'US',
        status: 'active',
        sourceUrl: 'https://example.com/empty-disc',
      }),
    ).rejects.toThrow();

    await expect(
      db.insert(venues).values({
        slug: 'dup-disc',
        nameEn: 'Dup Disc',
        country: 'US',
        region: 'Kentucky',
        timezone: 'America/New_York',
        lat: 38,
        lng: -84,
        surface: ['dirt'],
        direction: 'left',
        disciplines: ['gallop', 'gallop'],
        organiser: 'US',
        status: 'active',
        sourceUrl: 'https://example.com/dup-disc',
      }),
    ).rejects.toThrow();

    await expect(
      db.execute(sql`
        INSERT INTO venues (slug, name_en, country, region, timezone, lat, lng, surface, direction, disciplines, organiser, status, source_url)
        VALUES ('null-disc', 'Null Disc', 'US', 'Kentucky', 'America/New_York', 38, -84, ARRAY['dirt']::venue_surface[], 'left', ARRAY['gallop', NULL]::discipline[], 'US', 'active', 'https://example.com/null-disc')
      `),
    ).rejects.toThrow();

    await expect(
      db.execute(sql`
        INSERT INTO venues (slug, name_en, country, region, timezone, lat, lng, surface, direction, discipline, disciplines, organiser, status, source_url)
        VALUES ('direct-disc', 'Direct Disc', 'US', 'Kentucky', 'America/New_York', 38, -84, ARRAY['dirt']::venue_surface[], 'left', 'harness'::discipline, ARRAY['gallop']::discipline[], 'US', 'active', 'https://example.com/direct-disc')
      `),
    ).rejects.toThrow();
  });
});

describe('race disciplines migration backfill', () => {
  it('backfills existing venues rows cleanly when venues move to a list of disciplines', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { PGlite } = await import('@electric-sql/pglite');
    const migDir = path.resolve(import.meta.dirname, '../../drizzle');
    const pg = new PGlite();
    const target = '0008_race_rules_and_disciplines.sql';
    const earlier = fs.readdirSync(migDir).filter((f) => f.endsWith('.sql') && f < target).sort();
    for (const file of earlier) {
      const sqlText = fs.readFileSync(path.join(migDir, file), 'utf8');
      for (const stmt of sqlText.split('--> statement-breakpoint')) {
        if (stmt.trim()) await pg.exec(stmt);
      }
    }
    await pg.exec(`
      INSERT INTO venues (slug, name_en, country, region, timezone, lat, lng, surface, direction, discipline, organiser, status, source_url)
      VALUES ('legacy-harness', 'Legacy Harness', 'US', 'Kentucky', 'America/New_York', 38, -84, ARRAY['dirt']::venue_surface[], 'left', 'harness'::discipline, 'US', 'active', 'https://example.com/legacy-harness')
    `);
    const upgrade = fs.readFileSync(path.join(migDir, target), 'utf8');
    for (const stmt of upgrade.split('--> statement-breakpoint')) {
      if (stmt.trim()) await pg.exec(stmt);
    }
    const res = await pg.query<{ slug: string; discipline: string; disciplines: string[] }>(
      `SELECT slug, discipline, disciplines::text[] AS disciplines FROM venues WHERE slug = 'legacy-harness'`,
    );
    expect(res.rows).toEqual([
      { slug: 'legacy-harness', discipline: 'harness', disciplines: ['harness'] },
    ]);
  });
});
