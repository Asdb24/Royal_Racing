import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from './client';
import {
  horseJockeys,
  horseTitles,
  horses,
  imports,
  jockeys,
  raceDays,
  raceDayStands,
  raceSeries,
  races,
  stands,
  venueEventHorses,
  venueEvents,
  venues,
} from './schema';
import { createTestDb } from './testing';

describe('content schema', () => {
  let db: Db;
  let venueId: number;
  let seriesId: number;
  let standId: number;

  beforeEach(async () => {
    db = await createTestDb();
    const [venue] = await db
      .insert(venues)
      .values({
        slug: 'tokyo',
        nameEn: 'Tokyo Racecourse',
        nameJa: '東京競馬場',
        country: 'JP',
        region: 'Tokyo',
        timezone: 'Asia/Tokyo',
        lat: 35.6625,
        lng: 139.485,
        surface: 'both',
        direction: 'left',
        discipline: 'gallop',
        organiser: 'JRA',
        status: 'active',
        circumferenceM: 2083,
        sourceUrl: 'https://japanracing.jp/en/racing/go_racing/jra_racecourses/course_details/tokyo.html',
      })
      .returning();
    venueId = venue!.id;

    const [series] = await db
      .insert(raceSeries)
      .values({
        slug: 'tokyo-yushun',
        nameEn: 'Tokyo Yushun (Japanese Derby)',
        nameJa: '日本ダービー',
      })
      .returning();
    seriesId = series!.id;

    const [stand] = await db
      .insert(stands)
      .values({
        venueId,
        code: 'main',
        kind: 'reserved',
        capacity: 180,
        covered: true,
        trackView: 'finish',
      })
      .returning();
    standId = stand!.id;
  });

  function insertEvent(overrides: Partial<typeof venueEvents.$inferInsert> = {}) {
    return db.insert(venueEvents).values({
      venueId,
      year: 1933,
      kind: 'founding',
      titleEn: 'Opening day',
      titleJa: '開場',
      titleVi: 'Khai trương',
      bodyEn: 'Tokyo Racecourse opened in Fuchu.',
      bodyJa: '東京競馬場が府中に開場しました。',
      bodyVi: 'Trường đua Tokyo khai trương tại Fuchu.',
      featured: true,
      sourceUrl: 'https://en.wikipedia.org/wiki/Tokyo_Racecourse',
      ...overrides,
    });
  }

  function insertHorse(overrides: Partial<typeof horses.$inferInsert> = {}) {
    return db.insert(horses).values({
      slug: 'deep-impact',
      name: 'Deep Impact',
      nameJa: 'ディープインパクト',
      country: 'JP',
      foaledYear: 2002,
      sex: 'horse',
      starts: 14,
      wins: 12,
      active: false,
      legend: true,
      silkPattern: 'diamond',
      silkColorA: '#1d4ed8',
      silkColorB: '#facc15',
      sourceUrl: 'https://en.wikipedia.org/wiki/Deep_Impact_(horse)',
      ...overrides,
    });
  }

  async function insertDay(onDate: string, slug = `tokyo-${onDate}`) {
    const [day] = await db
      .insert(raceDays)
      .values({
        slug,
        venueId,
        onDate,
        firstRaceAt: new Date(`${onDate}T01:00:00Z`),
        timeEstimated: true,
        status: 'on_sale',
        dateStatus: 'confirmed',
      })
      .returning();
    return day!;
  }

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
      [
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
      ].sort(),
    );
  });

  it('rejects venue events without an http(s) sourceUrl', async () => {
    await expect(insertEvent({ sourceUrl: '' })).rejects.toThrow();
    await expect(insertEvent({ sourceUrl: 'ftp://example.com/a' })).rejects.toThrow();
  });

  it('rejects horses with wins greater than starts or negative counts', async () => {
    await expect(insertHorse({ starts: 3, wins: 4 })).rejects.toThrow();
    await expect(insertHorse({ starts: -1, wins: 0 })).rejects.toThrow();
    await expect(insertHorse({ starts: 2, wins: -1 })).rejects.toThrow();
  });

  it('rejects venues, horses, jockeys, and races with invalid sourceUrl', async () => {
    await expect(
      db.insert(venues).values({
        slug: 'bad-venue',
        nameEn: 'Bad',
        country: 'JP',
        region: 'Tokyo',
        timezone: 'Asia/Tokyo',
        lat: 35,
        lng: 139,
        surface: 'turf',
        direction: 'left',
        discipline: 'gallop',
        organiser: 'JRA',
        status: 'active',
        sourceUrl: 'not-a-url',
      }),
    ).rejects.toThrow();
    await expect(insertHorse({ sourceUrl: '' })).rejects.toThrow();
    await expect(
      db.insert(jockeys).values({
        slug: 'bad-jockey',
        name: 'Bad Jockey',
        country: 'JP',
        noteEn: 'n',
        noteJa: 'n',
        noteVi: 'n',
        sourceUrl: 'javascript:alert(1)',
      }),
    ).rejects.toThrow();

    const day = await insertDay('2027-05-30');
    await expect(
      db.insert(races).values({
        seriesId,
        raceDayId: day.id,
        season: 2027,
        grade: 'G1',
        obstacle: false,
        distanceM: 2400,
        surface: 'turf',
        sourceGroup: 'jra-graded',
        sourceUrl: '',
      }),
    ).rejects.toThrow();
  });

  it('enforces one race day per venue and date', async () => {
    await insertDay('2027-05-30', 'tokyo-2027-05-30');
    await expect(insertDay('2027-05-30', 'tokyo-2027-05-30-dup')).rejects.toThrow();
  });

  it('enforces one race per series and season', async () => {
    const day1 = await insertDay('2027-05-30');
    const day2 = await insertDay('2027-05-31');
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

    const day = await insertDay('2027-05-30');
    await expect(
      db.insert(raceDayStands).values({
        raceDayId: day.id,
        standId,
        priceMinor: 0,
        currency: 'JPY',
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(raceDayStands).values({
        raceDayId: day.id,
        standId,
        priceMinor: -100,
        currency: 'JPY',
      }),
    ).rejects.toThrow();
  });

  it('supports joining events, horses, titles, jockeys, and import logs', async () => {
    const [event] = await insertEvent().returning();
    const [horse] = await insertHorse().returning();
    const [jockey] = await db
      .insert(jockeys)
      .values({
        slug: 'yutaka-take',
        name: 'Yutaka Take',
        nameJa: '武豊',
        country: 'JP',
        noteEn: 'Champion jockey.',
        noteJa: '名手。',
        noteVi: 'Nài vô địch.',
        sourceUrl: 'https://en.wikipedia.org/wiki/Yutaka_Take',
      })
      .returning();

    await db.insert(venueEventHorses).values({ eventId: event!.id, horseId: horse!.id });
    await db.insert(horseTitles).values({
      horseId: horse!.id,
      titleEn: 'Japanese Triple Crown',
      year: 2005,
    });
    await db.insert(horseJockeys).values({ horseId: horse!.id, jockeyId: jockey!.id });
    await db.insert(imports).values({
      file: 'venues.csv',
      added: 1,
      changed: 0,
      missing: 0,
      ok: true,
    });

    await expect(
      db.insert(horseTitles).values({
        horseId: horse!.id,
        titleEn: 'Japanese Triple Crown',
        year: 2005,
      }),
    ).rejects.toThrow();

    const rows = await db.select().from(imports).where(eq(imports.file, 'venues.csv'));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.ok).toBe(true);
  });
});
