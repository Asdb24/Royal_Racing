import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { imports, raceDays, raceDayStands, raceSeries, races, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { importAll } from './plan';
import { raceRowSchema } from './rows';
import { RACES_HEADER, VENUES_HEADER, seedMinimalSeason, writeFixtureFile } from './test-fixtures';

async function countRaces(db: Db): Promise<number> {
  return (await db.select().from(races)).length;
}

async function raceExists(db: Db, slug: string): Promise<boolean> {
  const rows = await db
    .select({ id: races.id })
    .from(races)
    .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
    .where(eq(raceSeries.slug, slug));
  return rows.length > 0;
}

async function findDay(db: Db, slug: string) {
  const [day] = await db.select().from(raceDays).where(eq(raceDays.slug, slug));
  return day;
}

let db: Db;
let dir: string;

beforeEach(async () => {
  db = await createTestDb();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-import-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('raceRowSchema obstacle rule', () => {
  const baseRow = {
    slug: 'sample-race',
    name_en: 'Sample Race',
    name_ja: '',
    venue_slug: 'tokyo',
    on_date: '2027-05-01',
    date_status: 'confirmed',
    grade: 'G1',
    pending_grade: '',
    distance_m: '2000',
    start_local: '',
    source_url: 'https://example.com/race',
  };

  it('requires obstacle to be true if and only if surface is jump', () => {
    expect(raceRowSchema.safeParse({ ...baseRow, surface: 'jump', obstacle: 'true' }).success).toBe(true);
    expect(raceRowSchema.safeParse({ ...baseRow, surface: 'turf', obstacle: 'false' }).success).toBe(true);
    expect(raceRowSchema.safeParse({ ...baseRow, surface: 'dirt', obstacle: 'false' }).success).toBe(true);
    expect(raceRowSchema.safeParse({ ...baseRow, surface: 'synthetic', obstacle: 'false' }).success).toBe(true);

    expect(raceRowSchema.safeParse({ ...baseRow, surface: 'jump', obstacle: 'false' }).success).toBe(false);
    expect(raceRowSchema.safeParse({ ...baseRow, surface: 'turf', obstacle: 'true' }).success).toBe(false);
    expect(raceRowSchema.safeParse({ ...baseRow, surface: 'dirt', obstacle: 'true' }).success).toBe(false);
    expect(raceRowSchema.safeParse({ ...baseRow, surface: 'synthetic', obstacle: 'true' }).success).toBe(false);
  });
});

describe('importAll core seasons', () => {
  it('skips missing optional CSVs, writes nothing on dry run, and is idempotent', async () => {
    seedMinimalSeason(dir);
    const dry = await importAll(db, dir, { write: false });
    expect(dry.ok).toBe(true);
    expect(await countRaces(db)).toBe(0);
    expect((await db.select().from(venues)).length).toBe(0);
    expect((await db.select().from(imports)).length).toBe(0);

    const first = await importAll(db, dir, { write: true });
    expect(first.ok).toBe(true);
    expect(first.files).toEqual(dry.files);
    expect(await countRaces(db)).toBe(3);

    const second = await importAll(db, dir, { write: true });
    expect(second.ok).toBe(true);
    expect(second.files.every((f) => f.added === 0 && f.changed === 0 && f.missing.length === 0)).toBe(true);
  });

  it('reports missing rows and refuses to delete or commit partial updates', async () => {
    seedMinimalSeason(dir);
    await importAll(db, dir, { write: true });
    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'fairy-stakes,Fairy Stakes,フェアリーS,nakayama,2027-01-10,confirmed,G3,,turf,1600,false,,https://jra.jp/2027',
      ].join('\n') + '\n',
    );
    const check = await importAll(db, dir, { write: false });
    const report = await importAll(db, dir, { write: true });
    expect(check.ok).toBe(false);
    expect(report.ok).toBe(false);
    expect(report.files.flatMap((f) => f.missing)).toContain('arima-kinen');
    expect(await raceExists(db, 'arima-kinen')).toBe(true);
  });
});

describe('importAll race days and admin preservation', () => {
  it('merges same-day races, computes firstRaceAt, and normalizes Japanese names', async () => {
    writeFixtureFile(
      dir,
      'venues.csv',
      [
        VENUES_HEADER,
        'nakayama,Nakayama Racecourse,中山競馬場,JP,Chiba,Asia/Tokyo,35.72556,139.9625,dirt;turf,right,gallop,JRA,active,1840,https://japanracing.jp/nakayama',
        'churchill-downs,Churchill Downs,,US,Kentucky,America/Kentucky/Louisville,38.20294,-85.77003,dirt;turf,left,gallop,US,active,1609,https://www.kentuckyderby.com',
      ].join('\n') + '\n',
    );
    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'nakayama-kimpai,Nakayama Kimpai,中山金杯,nakayama,2027-01-04,confirmed,G3,,turf,2000,false,,https://jra.jp/2027',
        'fairy-stakes,Fairy Stakes,フェアリーS,nakayama,2027-01-10,confirmed,G3,,turf,1600,false,,https://jra.jp/2027',
        'early-race,Early Race,早朝S,nakayama,2027-05-02,confirmed,G3,,turf,1600,false,09:30,https://jra.jp/2027',
      ].join('\n') + '\n',
    );
    writeFixtureFile(
      dir,
      'seasons/2027/jra-listed.csv',
      [RACES_HEADER, 'junior-cup,Junior Cup,ジュニアカップ,nakayama,2027-01-04,tentative,L,,turf,1600,false,,https://jra.jp/2027'].join('\n') + '\n',
    );
    writeFixtureFile(
      dir,
      'seasons/2027/us-graded.csv',
      [RACES_HEADER, 'kentucky-derby,Kentucky Derby,,churchill-downs,2027-05-01,confirmed,G1,,dirt,2012,false,18:57,https://www.kentuckyderby.com/tickets/2027/'].join('\n') + '\n',
    );

    expect((await importAll(db, dir, { write: true })).ok).toBe(true);
    expect((await db.select().from(raceDays)).length).toBe(4);
    expect((await findDay(db, 'nakayama-2027-01-04'))?.dateStatus).toBe('tentative');
    expect((await findDay(db, 'churchill-downs-2027-05-01'))?.firstRaceAt.toISOString()).toBe('2027-05-01T15:00:00.000Z');
    expect((await findDay(db, 'nakayama-2027-05-02'))?.firstRaceAt.toISOString()).toBe('2027-05-02T00:30:00.000Z');
    const [series] = await db.select().from(raceSeries).where(eq(raceSeries.slug, 'fairy-stakes'));
    expect(series?.nameJa).toBe('フェアリーステークス');
  });
});

describe('importAll admin preservation', () => {
  it('preserves admin-edited stand prices and race day status on re-import', async () => {
    seedMinimalSeason(dir);
    await importAll(db, dir, { write: true });
    const [day] = await db.select().from(raceDays).where(eq(raceDays.slug, 'nakayama-2027-12-26'));
    await db.update(raceDays).set({ status: 'closed' }).where(eq(raceDays.id, day!.id));
    await db.update(raceDayStands).set({ priceMinor: 55000 }).where(eq(raceDayStands.raceDayId, day!.id));

    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'fairy-stakes,Fairy Stakes,フェアリーS,nakayama,2027-01-10,confirmed,G3,,turf,1600,false,,https://jra.jp/2027',
        'arima-kinen,Arima Kinen,有馬記念,nakayama,2027-12-26,tentative,G1,,turf,2500,false,15:40,https://jra.jp/2027',
      ].join('\n') + '\n',
    );
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);
    const [afterDay] = await db.select().from(raceDays).where(eq(raceDays.id, day!.id));
    expect(afterDay?.status).toBe('closed');
    expect(afterDay?.dateStatus).toBe('tentative');
    const prices = await db.select().from(raceDayStands).where(eq(raceDayStands.raceDayId, day!.id));
    expect(prices.every((p) => p.priceMinor === 55000)).toBe(true);
  });
});

describe('importAll validation', () => {
  it('writes nothing when venue_slug is missing or slugs are invalid', async () => {
    writeFixtureFile(
      dir,
      'venues.csv',
      [VENUES_HEADER, 'tokyo,Tokyo Racecourse,東京競馬場,JP,Tokyo,Asia/Tokyo,35.6625,139.485,dirt;turf,left,gallop,JRA,active,2083,https://japanracing.jp/tokyo'].join('\n') + '\n',
    );
    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'good-race,Good Race,東京S,tokyo,2027-05-01,confirmed,G3,,turf,1600,false,,https://jra.jp/2027',
        'bad-race,Bad Race,謎S,ghost-track,2027-05-02,confirmed,G3,,turf,1600,false,,https://jra.jp/2027',
      ].join('\n') + '\n',
    );
    await expect(importAll(db, dir, { write: true })).rejects.toThrow(/venue_slug/);
    expect(await countRaces(db)).toBe(0);
    expect((await db.select().from(venues)).length).toBe(0);

    writeFixtureFile(
      dir,
      'venues.csv',
      [VENUES_HEADER, 'Tokyo_Bad!,Tokyo Racecourse,東京競馬場,JP,Tokyo,Asia/Tokyo,35.6625,139.485,dirt;turf,left,gallop,JRA,active,2083,https://japanracing.jp/tokyo'].join('\n') + '\n',
    );
    await expect(importAll(db, dir, { write: true })).rejects.toThrow(/dòng 2/);
  });
});

describe('importAll surfaces and legacy file rejection', () => {
  it('rejects bad venue surfaces, accepts synthetic arrays, and rejects us-featured.csv', async () => {
    for (const badSurface of ['both', 'dirt;dirt', 'dirt;;turf', ';dirt', 'dirt;', '']) {
      writeFixtureFile(
        dir,
        'venues.csv',
        [VENUES_HEADER, `tokyo,Tokyo Racecourse,東京競馬場,JP,Tokyo,Asia/Tokyo,35.6625,139.485,${badSurface},left,gallop,JRA,active,2083,https://japanracing.jp/tokyo`].join('\n') + '\n',
      );
      await expect(importAll(db, dir, { write: true }), `surface="${badSurface}"`).rejects.toThrow(/surface/);
    }

    writeFixtureFile(
      dir,
      'venues.csv',
      [VENUES_HEADER, 'turfway-park,Turfway Park,,US,Kentucky,America/Kentucky/Louisville,39.008,-84.633,turf;synthetic;dirt,left,gallop,US,active,1609,https://example.com/turfway'].join('\n') + '\n',
    );
    writeFixtureFile(
      dir,
      'seasons/2027/us-graded.csv',
      [RACES_HEADER, 'jeff-ruby-steaks,Jeff Ruby Steaks,,turfway-park,2027-03-20,confirmed,G3,,synthetic,1811,false,,https://example.com/jeff-ruby'].join('\n') + '\n',
    );
    writeFixtureFile(
      dir,
      'seasons/2027/us-listed.csv',
      [RACES_HEADER, 'synthetic-listed,Synthetic Listed,,turfway-park,2027-03-27,tentative,L,,synthetic,1609,false,,https://example.com/synthetic-listed'].join('\n') + '\n',
    );
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);
    const [venue] = await db.select().from(venues).where(eq(venues.slug, 'turfway-park'));
    expect(venue?.surface).toEqual(['dirt', 'turf', 'synthetic']);

    const check = await importAll(db, dir, { write: false });
    const second = await importAll(db, dir, { write: true });
    expect(check.files.every((f) => f.added === 0 && f.changed === 0)).toBe(true);
    expect(second.files.every((f) => f.added === 0 && f.changed === 0)).toBe(true);

    writeFixtureFile(
      dir,
      'seasons/2027/us-featured.csv',
      [RACES_HEADER, 'old-race,Old Race,,turfway-park,2027-04-03,confirmed,G1,,dirt,2000,false,,https://example.com/old'].join('\n') + '\n',
    );
    await expect(importAll(db, dir, { write: true })).rejects.toThrow(/us-featured\.csv/);
  });
});

describe('importAll diff parity', () => {
  it('keeps plan and apply changed counts aligned across multi-season series name updates', async () => {
    seedMinimalSeason(dir);
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);
    writeFixtureFile(
      dir,
      'seasons/2028/jra-graded.csv',
      [RACES_HEADER, 'arima-kinen,Arima Kinen Renamed,有馬記念,nakayama,2028-12-24,tentative,G1,,turf,2500,false,15:40,https://jra.jp/2028'].join('\n') + '\n',
    );
    const planned = await importAll(db, dir, { write: false });
    const applied = await importAll(db, dir, { write: true });
    expect(planned.files.find((f) => f.file === 'seasons/2027/jra-graded.csv')?.changed).toBe(0);
    expect(applied.files.find((f) => f.file === 'seasons/2027/jra-graded.csv')?.changed).toBe(0);
    expect(planned.files).toEqual(applied.files);
  });

  it('persists earlier-season series rename even when a later season still has the old name', async () => {
    seedMinimalSeason(dir);
    writeFixtureFile(
      dir,
      'seasons/2028/jra-graded.csv',
      [RACES_HEADER, 'arima-kinen,Arima Kinen,有馬記念,nakayama,2028-12-24,tentative,G1,,turf,2500,false,15:40,https://jra.jp/2028'].join('\n') + '\n',
    );
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);

    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'fairy-stakes,Fairy Stakes,フェアリーS,nakayama,2027-01-10,confirmed,G3,,turf,1600,false,,https://jra.jp/2027',
        'arima-kinen,Arima Kinen GP,有馬記念,nakayama,2027-12-26,confirmed,G1,,turf,2500,false,,https://jra.jp/2027',
      ].join('\n') + '\n',
    );
    const planned = await importAll(db, dir, { write: false });
    const applied = await importAll(db, dir, { write: true });
    expect(planned.files).toEqual(applied.files);
    expect(applied.files.find((f) => f.file === 'seasons/2027/jra-graded.csv')?.changed).toBe(1);
    expect(applied.files.find((f) => f.file === 'seasons/2028/jra-graded.csv')?.changed).toBe(0);
    const [series] = await db.select().from(raceSeries).where(eq(raceSeries.slug, 'arima-kinen'));
    expect(series?.nameEn).toBe('Arima Kinen GP');
  });
});
