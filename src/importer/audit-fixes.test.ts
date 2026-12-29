import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { horseTitles, jockeys, raceDays, raceSeries, races, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import {
  finiteNumber,
  httpUrlSchema,
  nonEmptyText,
  optionalPositiveInt,
  optionalText,
} from './field-schemas';
import { loadImportDir } from './load';
import { importAll } from './plan';
import { raceRowSchema } from './rows';
import {
  EVENTS_HEADER,
  HORSES_HEADER,
  JOCKEYS_HEADER,
  RACES_HEADER,
  TITLES_HEADER,
  VENUES_HEADER,
  writeFixtureFile,
} from './test-fixtures';

let db: Db;
let dir: string;

beforeEach(async () => {
  db = await createTestDb();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-auditfix-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('H3 + L5 + L6: field-schemas hardening', () => {
  it('rejects circumference_m exceeding PostgreSQL int4 max', () => {
    const schema = optionalPositiveInt('circumference_m');
    expect(schema.safeParse('9999999999').success).toBe(false);
    expect(schema.safeParse('2147483648').success).toBe(false);
    expect(schema.safeParse('2147483647').success).toBe(true);
    expect(schema.safeParse('').success).toBe(true);
  });

  it('rejects NUL bytes in text and URL fields', () => {
    expect(nonEmptyText.safeParse('Tok\u0000yo').success).toBe(false);
    expect(nonEmptyText.safeParse('Best\u0000Horse').success).toBe(false);
    expect(optionalText.safeParse('Top\u0000jockey').success).toBe(false);
    expect(httpUrlSchema.safeParse('https://jra.jp/\u0000x').success).toBe(false);
  });

  it('rejects malformed URLs, credentials, bad chars, and surrounding whitespace', () => {
    const badUrls = [
      'https://[::invalid',
      'https://.',
      'https://example.com:notaport',
      'https://user:pass@example.com',
      'https://example.com/a"b',
      'https://example.com/a<b',
      'https://example.com/a>b',
      ' https://jra.jp',
      'https://jra.jp ',
      'https://jra.jp/a b',
    ];
    for (const url of badUrls) {
      expect(httpUrlSchema.safeParse(url).success, `expected reject: ${url}`).toBe(false);
    }
    expect(httpUrlSchema.safeParse('https://www.kentuckyderby.com/tickets/2027/').success).toBe(true);
  });

  it('rejects hex, binary, and octal literals in finiteNumber', () => {
    const lat = finiteNumber('lat', -90, 90);
    const lng = finiteNumber('lng', -180, 180);
    expect(lat.safeParse('0x10').success).toBe(false);
    expect(lng.safeParse('0b10').success).toBe(false);
    expect(lat.safeParse('0o10').success).toBe(false);
    expect(lat.safeParse('35.6625').success).toBe(true);
    expect(lng.safeParse('-85.77003').success).toBe(true);
  });
});

function seedTrimFixtures(targetDir: string): void {
  writeFixtureFile(targetDir, 'venues.csv', [VENUES_HEADER, 'tokyo,Tokyo,東京競馬場,JP,Tokyo,Asia/Tokyo,35.662,139.485,dirt;turf,left,gallop,JRA,active,2083,https://jra.jp/tokyo'].join('\n') + '\n');
  writeFixtureFile(targetDir, 'horses.csv', [HORSES_HEADER, 'deep-impact,Deep Impact,ディープインパクト,JP,2002,horse,14,12,,false,true,diamond,#1d4ed8,#facc15,https://example.com/di'].join('\n') + '\n');
  writeFixtureFile(targetDir, 'horse-titles.csv', [TITLES_HEADER, 'deep-impact,"  Triple Crown  ","  三冠  ","  Tam quan  ",2005'].join('\n') + '\n');
  writeFixtureFile(targetDir, 'jockeys.csv', [JOCKEYS_HEADER, 'yutaka-take,Yutaka Take,武豊,JP,"  Top rider.  ","  名手。  ","  Tay nài.  ",https://example.com/yt'].join('\n') + '\n');
  writeFixtureFile(targetDir, 'venue-events.csv', [EVENTS_HEADER, 'tokyo,2005,2005-05-29,victory,"Derby win","ダービー制覇","Vô địch Derby","S.","要。","T.","  First line.\nSecond line.  ","本。","N.",true,deep-impact,https://jra.jp/tokyo'].join('\n') + '\n');
}

describe('M7: trim trilingual text before dedup and persistence while preserving newlines', () => {
  it('detects duplicate venue events differing only by trailing space', () => {
    writeFixtureFile(
      dir,
      'venue-events.csv',
      [
        EVENTS_HEADER,
        'tokyo,1933,,founding,"Tokyo opens","東京開場","Khai trương Tokyo","S.","要。","T.","B.","本。","N.",true,,https://jra.jp/tokyo',
        'tokyo,1933,,founding,"Tokyo opens ","東京開場","Khai trương Tokyo","S.","要。","T.","B.","本。","N.",true,,https://jra.jp/tokyo',
      ].join('\n') + '\n',
    );
    expect(() => loadImportDir(dir)).toThrow(/trùng sự kiện/);
  });

  it('trims horse_titles and jockeys.note_en and preserves internal newlines in body_en', async () => {
    seedTrimFixtures(dir);
    const res = await importAll(db, dir, { write: true });
    expect(res.ok).toBe(true);
    const [title] = await db.select().from(horseTitles);
    expect(title).toMatchObject({ titleEn: 'Triple Crown', titleJa: '三冠', titleVi: 'Tam quan' });
    const [jockey] = await db.select().from(jockeys);
    expect(jockey).toMatchObject({ noteEn: 'Top rider.', noteJa: '名手。', noteVi: 'Tay nài.' });
    expect(loadImportDir(dir).venueEventFiles[0]?.rows[0]?.data.body_en).toBe('First line.\nSecond line.');
  });
});

function writeChurchillVenue(targetDir: string, tz: string, country = 'US'): void {
  writeFixtureFile(
    targetDir,
    'venues.csv',
    [VENUES_HEADER, `churchill,Churchill,,${country},Kentucky,${tz},38.203,-85.770,dirt;turf,left,gallop,US,active,1609,https://example.com/ch`].join('\n') + '\n',
  );
}

describe('H4: past race starts_at and first_race_at stay frozen on timezone change', () => {
  it('keeps past timestamps unchanged across 3 consecutive imports and a source_url edit', async () => {
    const now = new Date('2026-06-01T00:00:00Z');
    writeChurchillVenue(dir, 'America/New_York');
    writeFixtureFile(dir, 'seasons/2026/us-graded.csv', [RACES_HEADER, 'past-stake,Past Stake,,churchill,2026-01-10,confirmed,G3,,dirt,1600,false,15:00,https://example.com/p1'].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2027/us-graded.csv', [RACES_HEADER, 'future-stake,Future Stake,,churchill,2027-05-01,confirmed,G1,,dirt,2000,false,15:00,https://example.com/f1'].join('\n') + '\n');
    await importAll(db, dir, { write: true, now });

    const [pastDayBefore] = await db.select().from(raceDays).where(eq(raceDays.slug, 'churchill-2026-01-10'));
    const initialFirstRaceAt = pastDayBefore!.firstRaceAt.toISOString();
    writeChurchillVenue(dir, 'America/Chicago');
    expect((await importAll(db, dir, { write: true, now })).ok).toBe(true);
    expect((await importAll(db, dir, { write: true, now })).files.every((f) => f.changed === 0 && f.added === 0)).toBe(true);
    expect((await importAll(db, dir, { write: true, now })).files.every((f) => f.changed === 0 && f.added === 0)).toBe(true);

    writeFixtureFile(dir, 'seasons/2026/us-graded.csv', [RACES_HEADER, 'past-stake,Past Stake,,churchill,2026-01-10,confirmed,G3,,dirt,1600,false,15:00,https://example.com/p2'].join('\n') + '\n');
    expect((await importAll(db, dir, { write: true, now })).ok).toBe(true);

    const [pastRaceAfter] = await db.select({ startsAt: races.startsAt, sourceUrl: races.sourceUrl }).from(races).innerJoin(raceSeries, eq(races.seriesId, raceSeries.id)).where(and(eq(raceSeries.slug, 'past-stake'), eq(races.season, 2026)));
    const [pastDayAfter] = await db.select().from(raceDays).where(eq(raceDays.slug, 'churchill-2026-01-10'));
    const [futureRaceAfter] = await db.select({ startsAt: races.startsAt }).from(races).innerJoin(raceSeries, eq(races.seriesId, raceSeries.id)).where(and(eq(raceSeries.slug, 'future-stake'), eq(races.season, 2027)));
    expect(pastRaceAfter?.startsAt?.toISOString()).toBe('2026-01-10T20:00:00.000Z');
    expect(pastRaceAfter?.sourceUrl).toBe('https://example.com/p2');
    expect(pastDayAfter?.firstRaceAt.toISOString()).toBe(initialFirstRaceAt);
    expect(futureRaceAfter?.startsAt?.toISOString()).toBe('2027-05-01T20:00:00.000Z');
  });
});

describe('M8 + M9: venue status and country change guards', () => {
  it('blocks closing a venue with future on_sale race days and leaves DB unchanged', async () => {
    const now = new Date('2027-01-01T00:00:00Z');
    writeFixtureFile(dir, 'venues.csv', [VENUES_HEADER, 'tokyo,Tokyo,東京競馬場,JP,Tokyo,Asia/Tokyo,35.662,139.485,dirt;turf,left,gallop,JRA,active,2083,https://jra.jp/tokyo'].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [RACES_HEADER, 'japan-cup,Japan Cup,ジャパンC,tokyo,2027-11-28,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/jc'].join('\n') + '\n');
    await importAll(db, dir, { write: true, now });

    fs.rmSync(path.join(dir, 'seasons'), { recursive: true, force: true });
    writeFixtureFile(dir, 'venues.csv', [VENUES_HEADER, 'tokyo,Tokyo,東京競馬場,JP,Tokyo,Asia/Tokyo,35.662,139.485,dirt;turf,left,gallop,JRA,closed,2083,https://jra.jp/tokyo'].join('\n') + '\n');
    await expect(importAll(db, dir, { write: false, now })).rejects.toThrow(/tokyo.*1|tokyo[\s\S]*on_sale/);
    await expect(importAll(db, dir, { write: true, now })).rejects.toThrow(/tokyo.*1|tokyo[\s\S]*on_sale/);
    expect((await db.select().from(venues).where(eq(venues.slug, 'tokyo')))[0]?.status).toBe('active');
  });

  it('blocks changing venue country when race_day_stands exist and leaves DB unchanged', async () => {
    writeChurchillVenue(dir, 'America/New_York', 'US');
    writeFixtureFile(dir, 'seasons/2027/us-graded.csv', [RACES_HEADER, 'derby,Derby,,churchill,2027-05-01,confirmed,G1,,dirt,2000,false,18:57,https://example.com/d'].join('\n') + '\n');
    await importAll(db, dir, { write: true });

    fs.rmSync(path.join(dir, 'seasons'), { recursive: true, force: true });
    writeChurchillVenue(dir, 'America/New_York', 'JP');
    await expect(importAll(db, dir, { write: false })).rejects.toThrow(/country.*churchill/i);
    await expect(importAll(db, dir, { write: true })).rejects.toThrow(/country.*churchill/i);
    expect((await db.select().from(venues).where(eq(venues.slug, 'churchill')))[0]?.country).toBe('US');
  });
});

describe('L7: UTF-8 decode error includes filename', () => {
  it('mentions venues.csv when invalid UTF-8 bytes are present', () => {
    const file = path.join(dir, 'venues.csv');
    fs.writeFileSync(file, Buffer.from([0x73, 0x6c, 0x75, 0x67, 0x0a, 0xff, 0xfe]));
    expect(() => loadImportDir(dir)).toThrow(/venues\.csv/);
  });
});

function writeTokyoNakayamaVenues(targetDir: string, tokyoStatus: 'active' | 'closed'): void {
  writeFixtureFile(
    targetDir,
    'venues.csv',
    [
      VENUES_HEADER,
      `tokyo,Tokyo,東京競馬場,JP,Tokyo,Asia/Tokyo,35.662,139.485,dirt;turf,left,gallop,JRA,${tokyoStatus},2083,https://jra.jp/tokyo`,
      'nakayama,Nakayama,中山競馬場,JP,Chiba,Asia/Tokyo,35.726,139.961,dirt;turf,right,gallop,JRA,active,1667,https://jra.jp/nakayama',
    ].join('\n') + '\n',
  );
}

describe('C7: local_grade NUL guard', () => {
  it('raceRowSchema rejects local_grade containing NUL byte', () => {
    const parsed = raceRowSchema.safeParse({
      slug: 'sample-race',
      name_en: 'Sample Race',
      name_ja: '',
      venue_slug: 'tokyo',
      on_date: '2027-05-01',
      date_status: 'confirmed',
      grade: 'G1',
      pending_grade: '',
      local_grade: 'Jpn\u0000I',
      surface: 'turf',
      distance_m: '2000',
      obstacle: 'false',
      start_local: '15:00',
      source_url: 'https://jra.jp/sample',
    });
    expect(parsed.success).toBe(false);
  });
});

describe('C8: closing venue while moving last future race', () => {
  it('allows closing a venue when its last future race moves to an active venue in the same import', async () => {
    const now = new Date('2027-01-01T00:00:00Z');
    writeTokyoNakayamaVenues(dir, 'active');
    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [RACES_HEADER, 'japan-cup,Japan Cup,ジャパンC,tokyo,2027-11-28,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/jc'].join('\n') + '\n',
    );
    expect((await importAll(db, dir, { write: true, now })).ok).toBe(true);

    writeTokyoNakayamaVenues(dir, 'closed');
    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [RACES_HEADER, 'japan-cup,Japan Cup,ジャパンC,nakayama,2027-11-28,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/jc'].join('\n') + '\n',
    );
    expect((await importAll(db, dir, { write: false, now })).ok).toBe(true);
    expect((await importAll(db, dir, { write: true, now })).ok).toBe(true);
    expect((await db.select().from(venues).where(eq(venues.slug, 'tokyo')))[0]?.status).toBe('closed');
    expect(await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2027-11-28'))).toHaveLength(0);
  });

  it('keeps closing a venue blocked when another future on_sale day still remains', async () => {
    const now = new Date('2027-01-01T00:00:00Z');
    writeTokyoNakayamaVenues(dir, 'active');
    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [RACES_HEADER, 'japan-cup,Japan Cup,ジャパンC,tokyo,2027-11-28,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/jc'].join('\n') + '\n',
    );
    writeFixtureFile(
      dir,
      'seasons/2027/jra-listed.csv',
      [RACES_HEADER, 'yasuda-listed,Yasuda Listed,,tokyo,2027-06-06,confirmed,L,,turf,1600,false,15:40,https://jra.jp/yl'].join('\n') + '\n',
    );
    expect((await importAll(db, dir, { write: true, now })).ok).toBe(true);

    fs.rmSync(path.join(dir, 'seasons/2027/jra-listed.csv'));
    writeTokyoNakayamaVenues(dir, 'closed');
    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [RACES_HEADER, 'japan-cup,Japan Cup,ジャパンC,nakayama,2027-11-28,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/jc'].join('\n') + '\n',
    );
    await expect(importAll(db, dir, { write: false, now })).rejects.toThrow(/tokyo.*1|tokyo[\s\S]*on_sale/);
    await expect(importAll(db, dir, { write: true, now })).rejects.toThrow(/tokyo.*1|tokyo[\s\S]*on_sale/);
    expect((await db.select().from(venues).where(eq(venues.slug, 'tokyo')))[0]?.status).toBe('active');
  });
});

describe('IMP-2: closing a venue while its last future race is retired', () => {
  it('allows closing a venue while --retire-missing removes its last future race (IMP-2)', async () => {
    const now = new Date('2027-01-01T00:00:00Z');
    const arima = 'arima-kinen,Arima Kinen,有馬記念,nakayama,2027-12-26,confirmed,G1,,turf,2500,false,15:40,https://jra.jp/ak';
    const japanCup = 'japan-cup,Japan Cup,ジャパンC,tokyo,2027-11-28,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/jc';
    const writeRaces = (...rows: string[]) =>
      writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [RACES_HEADER, ...rows].join('\n') + '\n');
    writeTokyoNakayamaVenues(dir, 'active');
    writeRaces(japanCup, arima);
    expect((await importAll(db, dir, { write: true, now })).ok).toBe(true);

    writeTokyoNakayamaVenues(dir, 'closed');
    writeRaces(arima);
    // Without the flag the race stays, so the venue may not close.
    await expect(importAll(db, dir, { write: true, allowMissing: true, now })).rejects.toThrow(/tokyo[\s\S]*on_sale/);

    const retire = { retireMissing: true, maxRetire: 5, now };
    expect((await importAll(db, dir, { write: false, ...retire })).ok).toBe(true);
    expect((await importAll(db, dir, { write: true, ...retire })).ok).toBe(true);
    expect((await db.select().from(venues).where(eq(venues.slug, 'tokyo')))[0]?.status).toBe('closed');
    expect((await db.select().from(raceDays)).map((day) => day.slug)).toEqual(['nakayama-2027-12-26']);
  });
});
