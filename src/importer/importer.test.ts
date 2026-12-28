import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Db } from '@/db/client';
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
} from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { readCsv } from './csv';
import { importAll } from './plan';

const VENUES_HEADER =
  'slug,name_en,name_ja,country,region,timezone,lat,lng,surface,direction,discipline,organiser,status,circumference_m,source_url';
const RACES_HEADER =
  'slug,name_en,name_ja,venue_slug,on_date,date_status,grade,pending_grade,surface,distance_m,obstacle,start_local,source_url';

function writeFile(root: string, rel: string, content: string): void {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}

async function countRaces(db: Db): Promise<number> {
  return (await db.select().from(races)).length;
}

async function countRaceDays(db: Db): Promise<number> {
  return (await db.select().from(raceDays)).length;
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

describe('readCsv', () => {
  it('reads Excel CSV with BOM, CRLF, and quoted commas', () => {
    const text = '\uFEFFslug,name\r\na,"Queen, Cup"\r\n';
    expect(readCsv(text, z.object({ slug: z.string(), name: z.string() }), 'x.csv')).toEqual([
      { slug: 'a', name: 'Queen, Cup' },
    ]);
  });

  it('reads quoted fields containing embedded newlines and escaped quotes', () => {
    const text =
      'slug,note\r\na,"Line 1\nLine ""2"""\r\nb,"Row 3\r\ncontinued"\r\n';
    expect(readCsv(text, z.object({ slug: z.string(), note: z.string() }), 'x.csv')).toEqual([
      { slug: 'a', note: 'Line 1\nLine "2"' },
      { slug: 'b', note: 'Row 3\r\ncontinued' },
    ]);
  });

  it('collects all invalid rows with line numbers', () => {
    const schema = z.object({
      slug: z.string().regex(/^[a-z-]+$/),
      distanceM: z.coerce.number().int().positive(),
    });
    const text = 'slug,distanceM\nok-race,1600\nBAD SLUG,-1\nvalid,2000\n,abc\n';
    let message = '';
    try {
      readCsv(text, schema, 'jra-graded.csv');
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toMatch(/jra-graded\.csv dòng 3/);
    expect(message).toMatch(/jra-graded\.csv dòng 5/);
    expect(message).toMatch(/distanceM/);
  });

  it('reports every bad row matching plan format (lines 2 and 4)', () => {
    const schema = z.object({
      slug: z.string().min(1),
      distanceM: z.coerce.number().int().positive(),
    });
    const text = 'slug,distanceM\na,bad\nb,1200\nc,0\n';
    expect(() => readCsv(text, schema, 'jra-graded.csv')).toThrow(/dòng 2[\s\S]*dòng 4/);
  });

  it('reports missing and extra columns without aborting early', () => {
    const schema = z.object({ slug: z.string(), name: z.string(), grade: z.string() });
    const text = 'slug,name,grade\na,One\nb,Two,G1\nc,Three,G2,extra\n';
    expect(() => readCsv(text, schema, 'test.csv')).toThrow(/dòng 2[\s\S]*dòng 4/);
  });
});

describe('importAll', () => {
  let db: Db;
  let dir: string;

  beforeEach(async () => {
    db = await createTestDb();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-import-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function seedMinimalSeason() {
    writeFile(
      dir,
      'venues.csv',
      [
        VENUES_HEADER,
        'tokyo,Tokyo Racecourse,東京競馬場,JP,Tokyo,Asia/Tokyo,35.6625,139.485,both,left,gallop,JRA,active,2083,https://japanracing.jp/tokyo',
        'nakayama,Nakayama Racecourse,中山競馬場,JP,Chiba,Asia/Tokyo,35.72556,139.9625,both,right,gallop,JRA,active,1840,https://japanracing.jp/nakayama',
        'churchill-downs,Churchill Downs,,US,Kentucky,America/Kentucky/Louisville,38.20294,-85.77003,both,left,gallop,US,active,1609,https://www.kentuckyderby.com',
      ].join('\n') + '\n',
    );
    writeFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'fairy-stakes,Fairy Stakes,フェアリーS,nakayama,2027-01-10,confirmed,G3,,turf,1600,false,,https://jra.jp/2027',
        'arima-kinen,Arima Kinen,有馬記念,nakayama,2027-12-26,confirmed,G1,,turf,2500,false,,https://jra.jp/2027',
      ].join('\n') + '\n',
    );
    writeFile(
      dir,
      'seasons/2027/us-featured.csv',
      [
        RACES_HEADER,
        'kentucky-derby,Kentucky Derby,,churchill-downs,2027-05-01,confirmed,G1,,dirt,2012,false,18:57,https://www.kentuckyderby.com/tickets/2027/',
      ].join('\n') + '\n',
    );
  }

  it('skips missing optional CSV files cleanly', async () => {
    seedMinimalSeason();
    const report = await importAll(db, dir, { write: true });
    expect(report.ok).toBe(true);
    expect(await countRaces(db)).toBe(3);
  });

  it('imports twice with zero changes on second run', async () => {
    seedMinimalSeason();
    const first = await importAll(db, dir, { write: true });
    expect(first.ok).toBe(true);
    const second = await importAll(db, dir, { write: true });
    expect(second.ok).toBe(true);
    expect(second.files.every((f) => f.added === 0 && f.changed === 0 && f.missing.length === 0)).toBe(
      true,
    );
  });

  it('does not write anything when write is false', async () => {
    seedMinimalSeason();
    const report = await importAll(db, dir, { write: false });
    expect(report.ok).toBe(true);
    expect(await countRaces(db)).toBe(0);
    expect((await db.select().from(venues)).length).toBe(0);
    expect((await db.select().from(imports)).length).toBe(0);
  });

  it('reports missing rows and refuses to delete or commit partial updates', async () => {
    seedMinimalSeason();
    await importAll(db, dir, { write: true });

    writeFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'fairy-stakes,Fairy Stakes,フェアリーS,nakayama,2027-01-10,confirmed,G3,,turf,1600,false,,https://jra.jp/2027',
      ].join('\n') + '\n',
    );

    const report = await importAll(db, dir, { write: true });
    expect(report.ok).toBe(false);
    expect(report.files.flatMap((f) => f.missing)).toContain('arima-kinen');
    expect(await raceExists(db, 'arima-kinen')).toBe(true);
  });

  it('merges two races at the same venue and date into one race day', async () => {
    writeFile(
      dir,
      'venues.csv',
      [
        VENUES_HEADER,
        'nakayama,Nakayama Racecourse,中山競馬場,JP,Chiba,Asia/Tokyo,35.72556,139.9625,both,right,gallop,JRA,active,1840,https://japanracing.jp/nakayama',
      ].join('\n') + '\n',
    );
    writeFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'nakayama-kimpai,Nakayama Kimpai,中山金杯,nakayama,2027-01-04,confirmed,G3,,turf,2000,false,,https://jra.jp/2027',
      ].join('\n') + '\n',
    );
    writeFile(
      dir,
      'seasons/2027/jra-listed.csv',
      [
        RACES_HEADER,
        'junior-cup,Junior Cup,ジュニアカップ,nakayama,2027-01-04,tentative,L,,turf,1600,false,,https://jra.jp/2027',
      ].join('\n') + '\n',
    );

    const report = await importAll(db, dir, { write: true });
    expect(report.ok).toBe(true);
    expect(await countRaceDays(db)).toBe(1);
    expect((await findDay(db, 'nakayama-2027-01-04'))?.dateStatus).toBe('tentative');
  });

  it('sets firstRaceAt to venue opening hour instead of feature race post time', async () => {
    seedMinimalSeason();
    await importAll(db, dir, { write: true });
    const derbyDay = await findDay(db, 'churchill-downs-2027-05-01');
    expect(derbyDay?.firstRaceAt.toISOString()).toBe('2027-05-01T15:00:00.000Z');
  });

  it('clamps firstRaceAt to earliest race start when race starts before default opening hour', async () => {
    writeFile(
      dir,
      'venues.csv',
      [
        VENUES_HEADER,
        'nakayama,Nakayama Racecourse,中山競馬場,JP,Chiba,Asia/Tokyo,35.72556,139.9625,both,right,gallop,JRA,active,1840,https://japanracing.jp/nakayama',
      ].join('\n') + '\n',
    );
    writeFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'early-race,Early Race,早朝S,nakayama,2027-05-02,confirmed,G3,,turf,1600,false,09:30,https://jra.jp/2027',
      ].join('\n') + '\n',
    );

    await importAll(db, dir, { write: true });
    const day = await findDay(db, 'nakayama-2027-05-02');
    expect(day?.firstRaceAt.toISOString()).toBe('2027-05-02T00:30:00.000Z');
  });

  it('writes nothing when venue_slug does not exist', async () => {
    writeFile(
      dir,
      'venues.csv',
      [
        VENUES_HEADER,
        'tokyo,Tokyo Racecourse,東京競馬場,JP,Tokyo,Asia/Tokyo,35.6625,139.485,both,left,gallop,JRA,active,2083,https://japanracing.jp/tokyo',
      ].join('\n') + '\n',
    );
    writeFile(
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
  });

  it('preserves admin-edited stand prices and race day status on re-import', async () => {
    seedMinimalSeason();
    await importAll(db, dir, { write: true });

    const [day] = await db
      .select()
      .from(raceDays)
      .where(eq(raceDays.slug, 'nakayama-2027-12-26'));
    await db
      .update(raceDays)
      .set({ status: 'closed' })
      .where(eq(raceDays.id, day!.id));

    const [mainStand] = await db
      .select()
      .from(stands)
      .where(eq(stands.code, 'main'));
    await db
      .update(raceDayStands)
      .set({ priceMinor: 55000 })
      .where(eq(raceDayStands.raceDayId, day!.id));

    // Modify a race attribute so race_days & races are touched during re-import
    writeFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'fairy-stakes,Fairy Stakes,フェアリーS,nakayama,2027-01-10,confirmed,G3,,turf,1600,false,,https://jra.jp/2027',
        'arima-kinen,Arima Kinen,有馬記念,nakayama,2027-12-26,tentative,G1,,turf,2500,false,15:40,https://jra.jp/2027',
      ].join('\n') + '\n',
    );

    const report = await importAll(db, dir, { write: true });
    expect(report.ok).toBe(true);

    const [afterDay] = await db
      .select()
      .from(raceDays)
      .where(eq(raceDays.id, day!.id));
    expect(afterDay?.status).toBe('closed');
    expect(afterDay?.dateStatus).toBe('tentative');

    const prices = await db
      .select()
      .from(raceDayStands)
      .where(eq(raceDayStands.raceDayId, day!.id));
    expect(prices.every((p) => p.priceMinor === 55000)).toBe(true);
    expect(mainStand).toBeDefined();
  });

  it('imports normalizes Japanese race names before saving to race_series', async () => {
    seedMinimalSeason();
    await importAll(db, dir, { write: true });
    const [series] = await db
      .select()
      .from(raceSeries)
      .where(eq(raceSeries.slug, 'fairy-stakes'));
    expect(series?.nameJa).toBe('フェアリーステークス');
  });

  it('rejects weird slugs in CSV rows', async () => {
    writeFile(
      dir,
      'venues.csv',
      [
        VENUES_HEADER,
        'Tokyo_Bad!,Tokyo Racecourse,東京競馬場,JP,Tokyo,Asia/Tokyo,35.6625,139.485,both,left,gallop,JRA,active,2083,https://japanracing.jp/tokyo',
      ].join('\n') + '\n',
    );
    await expect(importAll(db, dir, { write: true })).rejects.toThrow(/dòng 2/);
    expect((await db.select().from(venues)).length).toBe(0);
  });

  it('imports sample horses, titles, jockeys, links, and trilingual venue events', async () => {
    seedMinimalSeason();
    writeFile(
      dir,
      'horses.csv',
      [
        'slug,name,name_ja,country,foaled_year,sex,starts,wins,active,legend,silk_pattern,silk_color_a,silk_color_b,source_url',
        'deep-impact,Deep Impact,ディープインパクト,JP,2002,horse,14,12,false,true,diamond,#1d4ed8,#facc15,https://en.wikipedia.org/wiki/Deep_Impact_(horse)',
      ].join('\n') + '\n',
    );
    writeFile(
      dir,
      'horse-titles.csv',
      ['horse_slug,title_en,year', 'deep-impact,Japanese Triple Crown,2005'].join('\n') + '\n',
    );
    writeFile(
      dir,
      'jockeys.csv',
      [
        'slug,name,name_ja,country,note_en,note_ja,note_vi,source_url',
        'yutaka-take,Yutaka Take,武豊,JP,"Record-breaking rider.","記録を打ち立てた名手。","Tay nài phá nhiều kỷ lục.",https://en.wikipedia.org/wiki/Yutaka_Take',
      ].join('\n') + '\n',
    );
    writeFile(
      dir,
      'horse-jockeys.csv',
      ['horse_slug,jockey_slug', 'deep-impact,yutaka-take'].join('\n') + '\n',
    );
    writeFile(
      dir,
      'venue-events.csv',
      [
        'venue_slug,year,on_date,kind,title_en,title_ja,title_vi,body_en,body_ja,body_vi,featured,horse_slugs,source_url',
        'tokyo,2005,2005-05-29,victory,"Derby win","ダービー制覇","Vô địch Derby","Deep Impact won, clearly.\nSecond sentence.","ディープインパクトが勝利しました。2文目。","Deep Impact chiến thắng. Câu thứ hai.",true,deep-impact,https://en.wikipedia.org/wiki/Tokyo_Racecourse',
      ].join('\n') + '\n',
    );

    const first = await importAll(db, dir, { write: true });
    expect(first.ok).toBe(true);
    expect((await db.select().from(horses)).length).toBe(1);
    expect((await db.select().from(horseTitles)).length).toBe(1);
    expect((await db.select().from(jockeys)).length).toBe(1);
    expect((await db.select().from(horseJockeys)).length).toBe(1);
    const events = await db.select().from(venueEvents);
    expect(events).toHaveLength(1);
    expect(events[0]!.bodyEn).toContain('\nSecond sentence.');
    expect(events[0]!.titleVi).toBe('Vô địch Derby');
    expect((await db.select().from(venueEventHorses)).length).toBe(1);

    const second = await importAll(db, dir, { write: true });
    expect(second.ok).toBe(true);
    expect(second.files.every((f) => f.added === 0 && f.changed === 0 && f.missing.length === 0)).toBe(
      true,
    );
  });
});
