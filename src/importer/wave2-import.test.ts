import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays, raceDayStands, raceSeries, races, stands, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { importAll } from './plan';
import { RACES_HEADER, VENUES_HEADER, writeFixtureFile } from './test-fixtures';

const LOCAL_HEADER =
  'slug,name_en,name_ja,venue_slug,on_date,date_status,grade,pending_grade,local_grade,surface,distance_m,obstacle,start_local,source_url';

function seedBaseVenues(dir: string): void {
  writeFixtureFile(
    dir,
    'venues.csv',
    [
      VENUES_HEADER,
      'tokyo,Tokyo Racecourse,東京競馬場,JP,Tokyo,Asia/Tokyo,35.6625,139.485,dirt;turf,left,gallop,JRA,active,2083,https://japanracing.jp/tokyo',
      'kasamatsu,Kasamatsu Racecourse,笠松競馬場,JP,Gifu,Asia/Tokyo,35.367,136.758,dirt,right,gallop,NAR,active,1100,https://www.kasamatsu-keiba.com',
      'obihiro,Obihiro Racecourse,帯広競馬場,JP,Hokkaido,Asia/Tokyo,42.922,143.164,dirt,straight,banei,NAR,active,200,https://www.banei-keiba.or.jp',
      'churchill-downs,Churchill Downs,,US,Kentucky,America/Kentucky/Louisville,38.20294,-85.77003,dirt;turf,left,gallop,US,active,1609,https://www.kentuckyderby.com',
      'meadowlands,Meadowlands Racetrack,メドウランズ競馬場,US,New Jersey,America/New_York,40.8175,-74.0725,dirt;turf,left,gallop;harness,US,active,1609,https://playmeadowlands.com',
      'the-red-mile,The Red Mile,,US,Kentucky,America/New_York,38.037,-84.512,dirt,left,harness,US,active,1609,https://www.redmileky.com',
    ].join('\n') + '\n',
  );
}

let db: Db;
let dir: string;

beforeEach(async () => {
  db = await createTestDb();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-w2-imp-'));
  seedBaseVenues(dir);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function writeMixedDayDir(root: string): void {
  writeFixtureFile(
    root,
    'seasons/2027/jra-graded.csv',
    [RACES_HEADER, 'tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/d'].join('\n') + '\n',
  );
  writeFixtureFile(
    root,
    'seasons/2027/nar-local.csv',
    [LOCAL_HEADER, 'kasamatsu-cup,Kasamatsu Cup,笠松カップ,kasamatsu,2027-04-01,tentative,,,重賞,dirt,1400,false,,https://www.kasamatsu-keiba.com'].join('\n') + '\n',
  );
  writeFixtureFile(
    root,
    'seasons/2027/banei.csv',
    [LOCAL_HEADER, 'banei-kinen,Banei Kinen,ばんえい記念,obihiro,2027-03-21,confirmed,,,BG1,dirt,200,false,,https://www.banei-keiba.or.jp'].join('\n') + '\n',
  );
  writeFixtureFile(
    root,
    'seasons/2027/us-harness.csv',
    [
      LOCAL_HEADER,
      'red-mile-trot,Red Mile Trot,,the-red-mile,2027-10-22,tentative,,,,dirt,1609,false,,https://www.redmileky.com',
      'meadowlands-pace,Meadowlands Pace,,meadowlands,2027-07-10,tentative,,,,dirt,1609,false,,https://playmeadowlands.com',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    root,
    'seasons/2027/us-graded.csv',
    [RACES_HEADER, 'meadowlands-gallop,Meadowlands Gallop,,meadowlands,2027-09-01,tentative,G3,,turf,1800,false,,https://playmeadowlands.com'].join('\n') + '\n',
  );
}

async function loadImportedBySlug(database: Db) {
  const rows = await database
    .select({
      slug: raceSeries.slug,
      grade: races.grade,
      localGrade: races.localGrade,
      discipline: races.discipline,
      sourceGroup: races.sourceGroup,
      venueDiscipline: venues.discipline,
      venueDisciplines: venues.disciplines,
    })
    .from(races)
    .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
    .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id));
  return new Map(rows.map((r) => [r.slug, r]));
}

describe('wave 2 importer format and idempotency', () => {
  it('imports legacy CSV without local_grade alongside wave 2 CSVs and seeds stands/prices', async () => {
    writeMixedDayDir(dir);
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);

    const second = await importAll(db, dir, { write: true });
    expect(second.ok).toBe(true);
    expect(second.files.every((f) => f.added === 0 && f.changed === 0 && f.missing.length === 0)).toBe(true);

    const bySlug = await loadImportedBySlug(db);
    expect(bySlug.get('tokyo-yushun')).toMatchObject({ grade: 'G1', localGrade: null, discipline: 'gallop' });
    expect(bySlug.get('kasamatsu-cup')).toMatchObject({ grade: null, localGrade: '重賞', discipline: 'gallop', sourceGroup: 'nar-local' });
    expect(bySlug.get('banei-kinen')).toMatchObject({ grade: null, localGrade: 'BG1', discipline: 'banei', sourceGroup: 'banei' });
    expect(bySlug.get('red-mile-trot')).toMatchObject({ grade: null, localGrade: null, discipline: 'harness', sourceGroup: 'us-harness' });
    expect(bySlug.get('meadowlands-pace')).toMatchObject({
      grade: null,
      discipline: 'harness',
      venueDiscipline: 'gallop',
      venueDisciplines: ['gallop', 'harness'],
    });
    expect(bySlug.get('meadowlands-gallop')).toMatchObject({
      grade: 'G3',
      discipline: 'gallop',
      venueDiscipline: 'gallop',
      venueDisciplines: ['gallop', 'harness'],
    });

    expect(await db.select().from(stands)).toHaveLength(24);
    const [obihiroDay] = await db.select().from(raceDays).where(eq(raceDays.slug, 'obihiro-2027-03-21'));
    const obihiroPrices = await db.select().from(raceDayStands).where(eq(raceDayStands.raceDayId, obihiroDay!.id));
    expect(obihiroPrices).toHaveLength(4);
    expect(obihiroPrices.every((p) => p.currency === 'JPY' && p.priceMinor > 0)).toBe(true);

    const [rmDay] = await db.select().from(raceDays).where(eq(raceDays.slug, 'the-red-mile-2027-10-22'));
    const rmPrices = await db.select().from(raceDayStands).where(eq(raceDayStands.raceDayId, rmDay!.id));
    expect(rmPrices).toHaveLength(4);
    expect(rmPrices.every((p) => p.currency === 'USD' && p.priceMinor > 0)).toBe(true);
  });

  it('rejects local_grade containing NUL bytes and normalizes whitespace-only local_grade to null', async () => {
    writeFixtureFile(
      dir,
      'seasons/2027/nar-local.csv',
      [LOCAL_HEADER, 'nul-grade,Nul Grade,ヌル,kasamatsu,2027-04-02,tentative,,,\u0000   ,dirt,1400,false,,https://www.kasamatsu-keiba.com'].join('\n') + '\n',
    );
    await expect(importAll(db, dir, { write: true })).rejects.toThrow(/local_grade.*NUL/i);

    writeFixtureFile(
      dir,
      'seasons/2027/nar-local.csv',
      [LOCAL_HEADER, 'blank-grade,Blank Grade,ブランク,kasamatsu,2027-04-02,tentative,,,   ,dirt,1400,false,,https://www.kasamatsu-keiba.com'].join('\n') + '\n',
    );
    const rep = await importAll(db, dir, { write: true });
    expect(rep.ok).toBe(true);
    const bySlug = await loadImportedBySlug(db);
    expect(bySlug.get('blank-grade')).toMatchObject({ grade: null, localGrade: null });
  });
});

describe('duplicate (slug, season) and discipline validation', () => {
  it('fails clearly when same slug and season appear in two files and writes nothing', async () => {
    writeFixtureFile(
      dir,
      'seasons/2027/nar-dirt.csv',
      [RACES_HEADER, 'oguri-cap-kinen,Oguri Cap Kinen,オグリキャップ記念,kasamatsu,2027-05-27,confirmed,,,dirt,1400,false,,https://www.jra.go.jp/kouryu.pdf'].join('\n') + '\n',
    );
    writeFixtureFile(
      dir,
      'seasons/2027/nar-local.csv',
      [LOCAL_HEADER, 'oguri-cap-kinen,Oguri Cap Kinen,オグリキャップ記念,kasamatsu,2027-05-27,confirmed,,,,dirt,1400,false,,https://www.jra.go.jp/kouryu.pdf'].join('\n') + '\n',
    );

    await expect(importAll(db, dir, { write: true })).rejects.toThrow(
      /oguri-cap-kinen[\s\S]*2027[\s\S]*nar-dirt\.csv|nar-dirt\.csv[\s\S]*nar-local\.csv[\s\S]*oguri-cap-kinen/,
    );
    expect(await db.select().from(races)).toHaveLength(0);
  });

  it('rejects mismatched venue disciplines for banei, harness, and gallop', async () => {
    writeFixtureFile(
      dir,
      'seasons/2027/banei.csv',
      [LOCAL_HEADER, 'bad-banei,Bad Banei,不正,tokyo,2027-03-21,confirmed,,,BG1,dirt,200,false,,https://www.banei-keiba.or.jp'].join('\n') + '\n',
    );
    writeFixtureFile(
      dir,
      'seasons/2027/us-harness.csv',
      [LOCAL_HEADER, 'bad-harness,Bad Harness,,churchill-downs,2027-07-10,tentative,,,,dirt,1609,false,,https://example.com'].join('\n') + '\n',
    );
    writeFixtureFile(
      dir,
      'seasons/2027/nar-dirt.csv',
      [RACES_HEADER, 'bad-gallop,Bad Gallop,不正,obihiro,2027-03-22,confirmed,G1,,dirt,200,false,,https://example.com'].join('\n') + '\n',
    );

    await expect(importAll(db, dir, { write: true })).rejects.toThrow(
      /nar-dirt\.csv[\s\S]*banei\.csv[\s\S]*us-harness\.csv/,
    );
    expect(await db.select().from(raceDays)).toHaveLength(0);
  });

  it('rejects harness races at meadowlands when venues.csv lists only gallop', async () => {
    writeFixtureFile(
      dir,
      'venues.csv',
      [
        VENUES_HEADER,
        'meadowlands,Meadowlands Racetrack,メドウランズ競馬場,US,New Jersey,America/New_York,40.8175,-74.0725,dirt;turf,left,gallop,US,active,1609,https://playmeadowlands.com',
      ].join('\n') + '\n',
    );
    writeFixtureFile(
      dir,
      'seasons/2027/us-harness.csv',
      [
        LOCAL_HEADER,
        'meadowlands-pace,Meadowlands Pace,,meadowlands,2027-07-10,tentative,,,,dirt,1609,false,,https://playmeadowlands.com',
      ].join('\n') + '\n',
    );
    await expect(importAll(db, dir, { write: true })).rejects.toThrow(/meadowlands.*gallop.*harness/);
    expect(await db.select().from(races)).toHaveLength(0);
    expect(await db.select().from(raceDays)).toHaveLength(0);
  });
});

describe('data-driven dual venue disciplines', () => {
  it('supports data-driven dual disciplines for any venue slug and detects order changes', async () => {
    writeFixtureFile(
      dir,
      'venues.csv',
      [
        VENUES_HEADER,
        'dual-park,Dual Park,,US,Kentucky,America/New_York,38.0,-84.5,dirt;turf,left,harness;gallop,US,active,1609,https://example.com/dual',
      ].join('\n') + '\n',
    );
    writeFixtureFile(
      dir,
      'seasons/2027/us-harness.csv',
      [LOCAL_HEADER, 'dual-trot,Dual Trot,,dual-park,2027-07-10,tentative,,,,dirt,1609,false,,https://example.com/t'].join('\n') + '\n',
    );
    writeFixtureFile(
      dir,
      'seasons/2027/us-graded.csv',
      [RACES_HEADER, 'dual-turf,Dual Turf,,dual-park,2027-09-01,tentative,G3,,turf,1800,false,,https://example.com/g'].join('\n') + '\n',
    );

    expect((await importAll(db, dir, { write: true })).ok).toBe(true);
    let [v] = await db.select().from(venues).where(eq(venues.slug, 'dual-park'));
    expect(v?.disciplines).toEqual(['harness', 'gallop']);
    expect(v?.discipline).toBe('harness');

    writeFixtureFile(
      dir,
      'venues.csv',
      [
        VENUES_HEADER,
        'dual-park,Dual Park,,US,Kentucky,America/New_York,38.0,-84.5,dirt;turf,left,gallop;harness,US,active,1609,https://example.com/dual',
      ].join('\n') + '\n',
    );
    const reordered = await importAll(db, dir, { write: true });
    expect(reordered.ok).toBe(true);
    expect(reordered.files.find((f) => f.file === 'venues.csv')).toMatchObject({ added: 0, changed: 1 });
    [v] = await db.select().from(venues).where(eq(venues.slug, 'dual-park'));
    expect(v?.disciplines).toEqual(['gallop', 'harness']);
    expect(v?.discipline).toBe('gallop');

    const again = await importAll(db, dir, { write: true });
    expect(again.files.find((f) => f.file === 'venues.csv')).toMatchObject({ added: 0, changed: 0 });
  });
});

describe('venue discipline CSV validation', () => {

  it.each(['', 'gallop;', ';gallop', 'gallop;;harness', 'gallop;gallop', 'gallop;trotting'])(
    'rejects invalid venue discipline CSV value %j',
    async (badDisc) => {
      writeFixtureFile(
        dir,
        'venues.csv',
        [
          VENUES_HEADER,
          `bad-venue,Bad Venue,,US,Kentucky,America/New_York,38.0,-84.5,dirt,left,${badDisc},US,active,1609,https://example.com/bad`,
        ].join('\n') + '\n',
      );
      await expect(importAll(db, dir, { write: true })).rejects.toThrow();
    },
  );
});
