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
import { readCsv, readCsvWithLines } from './csv';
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

  it('reports exact physical line numbers in CRLF files with multiline quoted cells', () => {
    // Physical lines:
    // 1: slug,note,distanceM
    // 2: a,"line1\r\n
    // 3: line2",1600
    // 4: b,"line1\r\n
    // 5: line2",1800
    // 6: c,ok,-5
    const schema = z.object({
      slug: z.string().regex(/^[a-z-]+$/),
      note: z.string(),
      distanceM: z.coerce.number().int().positive(),
    });
    const text =
      'slug,note,distanceM\r\n' +
      'a,"line1\r\nline2",1600\r\n' +
      'b,"line1\r\nline2",1800\r\n' +
      'c,ok,-5\r\n';
    let message = '';
    try {
      readCsv(text, schema, 'crlf.csv');
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toBe('crlf.csv dòng 6: distanceM Too small: expected number to be >0');
  });

  it('reports exact physical line numbers in LF files with multiline quoted cells', () => {
    // Physical lines:
    // 1: slug,note,distanceM
    // 2: a,"line1\n
    // 3: line2",1600
    // 4: b,"line1\n
    // 5: line2",1800
    // 6: c,ok,-5
    const schema = z.object({
      slug: z.string().regex(/^[a-z-]+$/),
      note: z.string(),
      distanceM: z.coerce.number().int().positive(),
    });
    const text =
      'slug,note,distanceM\n' +
      'a,"line1\nline2",1600\n' +
      'b,"line1\nline2",1800\n' +
      'c,ok,-5\n';
    let message = '';
    try {
      readCsv(text, schema, 'lf.csv');
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain('lf.csv dòng 6:');
  });

  it('reports exact physical line numbers with mixed LF/CRLF endings and preserves embedded CRLF', () => {
    // Physical lines:
    // 1: slug,note,distanceM  (CRLF)
    // 2: a,"r1\n              (LF inside CRLF row)
    // 3: r2",1200             (LF ending)
    // 4: b,"r3\r\n            (CRLF inside LF row)
    // 5: r4\r\n               (CRLF inside LF row)
    // 6: r5",1400             (CRLF ending)
    // 7: c,ok,0               (invalid on physical line 7)
    const schema = z.object({
      slug: z.string().min(1),
      note: z.string(),
      distanceM: z.coerce.number().int().positive(),
    });
    const validText =
      'slug,note,distanceM\r\n' +
      'a,"r1\nr2",1200\n' +
      'b,"r3\r\nr4\r\nr5",1400\r\n';
    const parsed = readCsvWithLines(validText, schema, 'mixed.csv');
    expect(parsed).toEqual([
      { line: 2, data: { slug: 'a', note: 'r1\nr2', distanceM: 1200 } },
      { line: 4, data: { slug: 'b', note: 'r3\r\nr4\r\nr5', distanceM: 1400 } },
    ]);

    const badText = validText + 'c,ok,0\n';
    expect(() => readCsv(badText, schema, 'mixed.csv')).toThrow(/^mixed\.csv dòng 7:/);
  });

  it('reports starting physical line for BOM + CRLF + skipped empty lines + multiline errors + column mismatch', () => {
    // Physical lines:
    // 1: \uFEFFslug,note,distanceM
    // 2: (empty)
    // 3: BAD,"line1\r\n
    // 4: line2",1600
    // 5: (empty)
    // 6: ok,"only-two-cols\r\n
    // 7: continued"
    // 8: c,ok,0
    const schema = z.object({
      slug: z.string().regex(/^[a-z-]+$/),
      note: z.string(),
      distanceM: z.coerce.number().int().positive(),
    });
    const text =
      '\uFEFFslug,note,distanceM\r\n' +
      '\r\n' +
      'BAD,"line1\r\nline2",1600\r\n' +
      '\r\n' +
      'ok,"only-two-cols\r\ncontinued"\r\n' +
      'c,ok,0\r\n';
    let message = '';
    try {
      readCsv(text, schema, 'bom-crlf.csv');
    } catch (err) {
      message = (err as Error).message;
    }
    const lines = message.split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^bom-crlf\.csv dòng 3:/);
    expect(lines[1]).toMatch(/^bom-crlf\.csv dòng 6:/);
    expect(lines[2]).toMatch(/^bom-crlf\.csv dòng 8:/);
  });

  it('reports exact physical line for unclosed quote syntax errors after CRLF multiline fields', () => {
    // Physical lines:
    // 1: a,b
    // 2: 1,"line1\r\n
    // 3: line2"
    // 4: 2,"unclosed
    const schema = z.object({ a: z.string(), b: z.string() });
    const text = 'a,b\r\n1,"line1\r\nline2"\r\n2,"unclosed';
    expect(() => readCsv(text, schema, 'bad.csv')).toThrow(/^bad\.csv dòng 4:/);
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
        'tokyo,Tokyo Racecourse,東京競馬場,JP,Tokyo,Asia/Tokyo,35.6625,139.485,dirt;turf,left,gallop,JRA,active,2083,https://japanracing.jp/tokyo',
        'nakayama,Nakayama Racecourse,中山競馬場,JP,Chiba,Asia/Tokyo,35.72556,139.9625,dirt;turf,right,gallop,JRA,active,1840,https://japanracing.jp/nakayama',
        'churchill-downs,Churchill Downs,,US,Kentucky,America/Kentucky/Louisville,38.20294,-85.77003,dirt;turf,left,gallop,US,active,1609,https://www.kentuckyderby.com',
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
      'seasons/2027/us-graded.csv',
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
        'nakayama,Nakayama Racecourse,中山競馬場,JP,Chiba,Asia/Tokyo,35.72556,139.9625,dirt;turf,right,gallop,JRA,active,1840,https://japanracing.jp/nakayama',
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
        'nakayama,Nakayama Racecourse,中山競馬場,JP,Chiba,Asia/Tokyo,35.72556,139.9625,dirt;turf,right,gallop,JRA,active,1840,https://japanracing.jp/nakayama',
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
        'tokyo,Tokyo Racecourse,東京競馬場,JP,Tokyo,Asia/Tokyo,35.6625,139.485,dirt;turf,left,gallop,JRA,active,2083,https://japanracing.jp/tokyo',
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
        'Tokyo_Bad!,Tokyo Racecourse,東京競馬場,JP,Tokyo,Asia/Tokyo,35.6625,139.485,dirt;turf,left,gallop,JRA,active,2083,https://japanracing.jp/tokyo',
      ].join('\n') + '\n',
    );
    await expect(importAll(db, dir, { write: true })).rejects.toThrow(/dòng 2/);
    expect((await db.select().from(venues)).length).toBe(0);
  });

  it('rejects old "both", duplicate, empty-segment, and empty venue surfaces', async () => {
    for (const badSurface of ['both', 'dirt;dirt', 'dirt;;turf', ';dirt', 'dirt;', '']) {
      writeFile(
        dir,
        'venues.csv',
        [
          VENUES_HEADER,
          `tokyo,Tokyo Racecourse,東京競馬場,JP,Tokyo,Asia/Tokyo,35.6625,139.485,${badSurface},left,gallop,JRA,active,2083,https://japanracing.jp/tokyo`,
        ].join('\n') + '\n',
      );
      await expect(importAll(db, dir, { write: true }), `surface="${badSurface}"`).rejects.toThrow(
        /surface/,
      );
    }
  });

  it('imports venue surface arrays (dirt;turf;synthetic) and synthetic races, rejecting us-featured.csv', async () => {
    writeFile(
      dir,
      'venues.csv',
      [
        VENUES_HEADER,
        'turfway-park,Turfway Park,,US,Kentucky,America/Kentucky/Louisville,39.008,-84.633,turf;synthetic;dirt,left,gallop,US,active,1609,https://example.com/turfway',
      ].join('\n') + '\n',
    );
    writeFile(
      dir,
      'seasons/2027/us-graded.csv',
      [
        RACES_HEADER,
        'jeff-ruby-steaks,Jeff Ruby Steaks,,turfway-park,2027-03-20,confirmed,G3,,synthetic,1811,false,,https://example.com/jeff-ruby',
      ].join('\n') + '\n',
    );
    writeFile(
      dir,
      'seasons/2027/us-listed.csv',
      [
        RACES_HEADER,
        'synthetic-listed,Synthetic Listed,,turfway-park,2027-03-27,tentative,L,,synthetic,1609,false,,https://example.com/synthetic-listed',
      ].join('\n') + '\n',
    );

    const first = await importAll(db, dir, { write: true });
    expect(first.ok).toBe(true);
    const [venue] = await db.select().from(venues).where(eq(venues.slug, 'turfway-park'));
    expect(venue?.surface).toEqual(['dirt', 'turf', 'synthetic']);

    const check = await importAll(db, dir, { write: false });
    expect(check.ok).toBe(true);
    expect(check.files.every((f) => f.added === 0 && f.changed === 0)).toBe(true);

    const second = await importAll(db, dir, { write: true });
    expect(second.ok).toBe(true);
    expect(second.files.every((f) => f.added === 0 && f.changed === 0)).toBe(true);

    // Reject obsolete us-featured.csv
    writeFile(
      dir,
      'seasons/2027/us-featured.csv',
      [
        RACES_HEADER,
        'old-race,Old Race,,turfway-park,2027-04-03,confirmed,G1,,dirt,2000,false,,https://example.com/old',
      ].join('\n') + '\n',
    );
    await expect(importAll(db, dir, { write: true })).rejects.toThrow(/us-featured\.csv/);
  });

  it('imports sample horses, trilingual titles, jockeys, links, and JP+US venue events', async () => {
    seedMinimalSeason();
    writeFile(
      dir,
      'horses.csv',
      [
        'slug,name,name_ja,country,foaled_year,sex,starts,wins,record_as_of,active,legend,silk_pattern,silk_color_a,silk_color_b,source_url',
        'deep-impact,Deep Impact,ディープインパクト,JP,2002,horse,14,12,,false,true,diamond,#1d4ed8,#facc15,https://en.wikipedia.org/wiki/Deep_Impact_(horse)',
        'active-star,Active Star,,US,2023,mare,5,4,2026-12-01,true,false,hoop,#0f766e,#ffffff,https://example.com/active-star',
      ].join('\n') + '\n',
    );
    writeFile(
      dir,
      'horse-titles.csv',
      [
        'horse_slug,title_en,title_ja,title_vi,year',
        'deep-impact,Japanese Triple Crown,中央競馬クラシック三冠,Tam quan Nhật Bản,2005',
      ].join('\n') + '\n',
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
        'venue_slug,year,on_date,kind,title_en,title_ja,title_vi,summary_en,summary_ja,summary_vi,body_en,body_ja,body_vi,featured,horse_slugs,source_url',
        'tokyo,2005,2005-05-29,victory,"Derby win","ダービー制覇","Vô địch Derby","Deep Impact won the 2005 Japanese Derby.","2005年の日本ダービーを制しました。","Deep Impact vô địch Japanese Derby năm 2005.","Deep Impact won, clearly.\nSecond sentence.","ディープインパクトが勝利しました。2文目。","Deep Impact chiến thắng. Câu thứ hai.",true,deep-impact;active-star,https://en.wikipedia.org/wiki/Tokyo_Racecourse',
      ].join('\n') + '\n',
    );
    writeFile(
      dir,
      'venue-events-us.csv',
      [
        'venue_slug,year,on_date,kind,title_en,title_ja,title_vi,summary_en,summary_ja,summary_vi,body_en,body_ja,body_vi,featured,horse_slugs,source_url',
        'churchill-downs,1875,,founding,"First Derby","第1回ダービー","Kỳ Derby đầu tiên","Churchill Downs hosted its first Derby in 1875.","1875年に第1回ケンタッキーダービーが開催されました。","Churchill Downs tổ chức kỳ Derby đầu tiên năm 1875.","First Kentucky Derby was run.","第1回が開催されました。","Kỳ Derby đầu tiên diễn ra.",true,,https://en.wikipedia.org/wiki/Churchill_Downs',
      ].join('\n') + '\n',
    );

    const first = await importAll(db, dir, { write: true });
    expect(first.ok).toBe(true);
    expect((await db.select().from(horses)).length).toBe(2);
    const [active] = await db.select().from(horses).where(eq(horses.slug, 'active-star'));
    expect(active?.recordAsOf).toBe('2026-12-01');
    const titles = await db.select().from(horseTitles);
    expect(titles).toHaveLength(1);
    expect(titles[0]!.titleJa).toBe('中央競馬クラシック三冠');
    expect(titles[0]!.titleVi).toBe('Tam quan Nhật Bản');
    expect((await db.select().from(jockeys)).length).toBe(1);
    expect((await db.select().from(horseJockeys)).length).toBe(1);
    const events = await db.select().from(venueEvents);
    expect(events).toHaveLength(2);
    const tokyoEvent = events.find((e) => e.titleEn === 'Derby win')!;
    expect(tokyoEvent.bodyEn).toContain('\nSecond sentence.');
    expect(tokyoEvent.summaryEn).toContain('2005 Japanese Derby');
    expect(tokyoEvent.titleVi).toBe('Vô địch Derby');
    expect((await db.select().from(venueEventHorses)).length).toBe(2);

    const second = await importAll(db, dir, { write: true });
    expect(second.ok).toBe(true);
    expect(second.files.every((f) => f.added === 0 && f.changed === 0 && f.missing.length === 0)).toBe(
      true,
    );

    // Update horse title translation and remove one horse link from venue-events.csv
    writeFile(
      dir,
      'horse-titles.csv',
      [
        'horse_slug,title_en,title_ja,title_vi,year',
        'deep-impact,Japanese Triple Crown,日本クラシック三冠,Tam quan Nhật Bản,2005',
      ].join('\n') + '\n',
    );
    writeFile(
      dir,
      'venue-events.csv',
      [
        'venue_slug,year,on_date,kind,title_en,title_ja,title_vi,summary_en,summary_ja,summary_vi,body_en,body_ja,body_vi,featured,horse_slugs,source_url',
        'tokyo,2005,2005-05-29,victory,"Derby win","ダービー制覇","Vô địch Derby","Deep Impact won the Derby convincingly.","日本ダービーを快勝しました。","Deep Impact vô địch Derby thuyết phục.","Deep Impact won, clearly.\nSecond sentence.","ディープインパクトが勝利しました。2文目。","Deep Impact chiến thắng. Câu thứ hai.",true,deep-impact,https://en.wikipedia.org/wiki/Tokyo_Racecourse',
      ].join('\n') + '\n',
    );

    const dry = await importAll(db, dir, { write: false });
    expect(dry.ok).toBe(true);
    expect(dry.files.find((f) => f.file === 'horse-titles.csv')?.changed).toBe(1);
    expect(dry.files.find((f) => f.file === 'venue-events.csv')?.changed).toBe(1);

    const third = await importAll(db, dir, { write: true });
    expect(third.ok).toBe(true);
    expect(third.files.find((f) => f.file === 'horse-titles.csv')?.changed).toBe(1);
    expect(third.files.find((f) => f.file === 'venue-events.csv')?.changed).toBe(1);
    expect((await db.select().from(venueEventHorses)).length).toBe(1);

    // Cross-file duplicate event rejected
    writeFile(
      dir,
      'venue-events-us.csv',
      [
        'venue_slug,year,on_date,kind,title_en,title_ja,title_vi,summary_en,summary_ja,summary_vi,body_en,body_ja,body_vi,featured,horse_slugs,source_url',
        'tokyo,2005,2005-05-29,victory,"Derby win","ダービー制覇","Vô địch Derby","Dup.","重複。","Trùng.","Dup.","重複。","Trùng.",false,,https://example.com/dup',
      ].join('\n') + '\n',
    );
    await expect(importAll(db, dir, { write: true })).rejects.toThrow(
      /venue-events-us\.csv dòng 2: trùng sự kiện/,
    );
  });

  it('rejects active horses without record_as_of', async () => {
    seedMinimalSeason();
    writeFile(
      dir,
      'horses.csv',
      [
        'slug,name,name_ja,country,foaled_year,sex,starts,wins,record_as_of,active,legend,silk_pattern,silk_color_a,silk_color_b,source_url',
        'active-missing-date,Active Horse,,JP,2023,horse,4,2,,true,false,spot,#1d4ed8,#ffffff,https://example.com/a',
      ].join('\n') + '\n',
    );
    await expect(importAll(db, dir, { write: true })).rejects.toThrow(/record_as_of/);
  });

  it('detects missing rows in venue-events-us.csv without deleting existing events', async () => {
    seedMinimalSeason();
    writeFile(
      dir,
      'venue-events.csv',
      [
        'venue_slug,year,on_date,kind,title_en,title_ja,title_vi,summary_en,summary_ja,summary_vi,body_en,body_ja,body_vi,featured,horse_slugs,source_url',
        'tokyo,1933,,founding,"Opening","開場","Khai trương","Opened in 1933.","1933年開場。","Mở năm 1933.","Body.","本文。","Nội dung.",true,,https://example.com/tokyo',
      ].join('\n') + '\n',
    );
    writeFile(
      dir,
      'venue-events-us.csv',
      [
        'venue_slug,year,on_date,kind,title_en,title_ja,title_vi,summary_en,summary_ja,summary_vi,body_en,body_ja,body_vi,featured,horse_slugs,source_url',
        'churchill-downs,1875,,founding,"First Derby","第1回ダービー","Kỳ Derby đầu","First Derby in 1875.","1875年開催。","Tổ chức 1875.","Body.","本文。","Nội dung.",true,,https://example.com/cd',
      ].join('\n') + '\n',
    );
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);

    writeFile(
      dir,
      'venue-events-us.csv',
      'venue_slug,year,on_date,kind,title_en,title_ja,title_vi,summary_en,summary_ja,summary_vi,body_en,body_ja,body_vi,featured,horse_slugs,source_url\n',
    );
    const report = await importAll(db, dir, { write: true });
    expect(report.ok).toBe(false);
    expect(report.files.find((f) => f.file === 'venue-events-us.csv')?.missing).toEqual([
      'churchill-downs|1875|First Derby',
    ]);
    expect((await db.select().from(venueEvents)).length).toBe(2);

    // JP-only re-import must NOT falsely report US events as missing
    fs.rmSync(path.join(dir, 'venue-events-us.csv'));
    const jpOnly = await importAll(db, dir, { write: true });
    expect(jpOnly.ok).toBe(true);
    expect(jpOnly.files.find((f) => f.file === 'venue-events.csv')?.missing).toEqual([]);

    // US venue inside venue-events.csv must be rejected
    writeFile(
      dir,
      'venue-events.csv',
      [
        'venue_slug,year,on_date,kind,title_en,title_ja,title_vi,summary_en,summary_ja,summary_vi,body_en,body_ja,body_vi,featured,horse_slugs,source_url',
        'churchill-downs,1875,,founding,"First Derby","第1回ダービー","Kỳ Derby đầu","First Derby in 1875.","1875年開催。","Tổ chức 1875.","Body.","本文。","Nội dung.",true,,https://example.com/cd',
      ].join('\n') + '\n',
    );
    await expect(importAll(db, dir, { write: true })).rejects.toThrow(/thuộc US, cần JP/);
  });

  it('keeps planImport and applyImport changed counts aligned across multi-season series name updates', async () => {
    seedMinimalSeason();
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);

    writeFile(
      dir,
      'seasons/2028/jra-graded.csv',
      [
        RACES_HEADER,
        'arima-kinen,Arima Kinen Renamed,有馬記念,nakayama,2028-12-24,tentative,G1,,turf,2500,false,15:40,https://jra.jp/2028',
      ].join('\n') + '\n',
    );

    const planned = await importAll(db, dir, { write: false });
    const applied = await importAll(db, dir, { write: true });
    expect(planned.files.find((f) => f.file === 'seasons/2027/jra-graded.csv')?.changed).toBe(0);
    expect(applied.files.find((f) => f.file === 'seasons/2027/jra-graded.csv')?.changed).toBe(0);
  });
});
