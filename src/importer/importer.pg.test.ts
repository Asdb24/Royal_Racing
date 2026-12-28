import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { runMigrations } from '@/db/migrate';
import * as schema from '@/db/schema';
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
import { importAll } from './plan';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

function requireTestDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL?.trim();
  const usage =
    'TEST_DATABASE_URL is required for PostgreSQL tests ' +
    '(e.g. TEST_DATABASE_URL=postgres://royal:royal@127.0.0.1:5434/royal npm run test:pg)';
  if (!url) {
    throw new Error(usage);
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Invalid TEST_DATABASE_URL "${url}". ${usage}`);
  }
  if (
    (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') ||
    parsed.hostname.length === 0
  ) {
    throw new Error(`Invalid TEST_DATABASE_URL "${url}". ${usage}`);
  }
  return url;
}

const TEST_DATABASE_URL = requireTestDatabaseUrl();

const VENUES_HEADER =
  'slug,name_en,name_ja,country,region,timezone,lat,lng,surface,direction,discipline,organiser,status,circumference_m,source_url';
const RACES_HEADER =
  'slug,name_en,name_ja,venue_slug,on_date,date_status,grade,pending_grade,surface,distance_m,obstacle,start_local,source_url';
const HORSES_HEADER =
  'slug,name,name_ja,country,foaled_year,sex,starts,wins,record_as_of,active,legend,silk_pattern,silk_color_a,silk_color_b,source_url';
const TITLES_HEADER = 'horse_slug,title_en,title_ja,title_vi,year';
const JOCKEYS_HEADER = 'slug,name,name_ja,country,note_en,note_ja,note_vi,source_url';
const HORSE_JOCKEYS_HEADER = 'horse_slug,jockey_slug';
const EVENTS_HEADER =
  'venue_slug,year,on_date,kind,title_en,title_ja,title_vi,summary_en,summary_ja,summary_vi,body_en,body_ja,body_vi,featured,horse_slugs,source_url';

function writeFile(root: string, rel: string, content: string): void {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}

function seedFixtureDir(dir: string): void {
  writeFile(
    dir,
    'venues.csv',
    [
      VENUES_HEADER,
      'tokyo,Tokyo Racecourse,東京競馬場,JP,Tokyo,Asia/Tokyo,35.6625,139.485,dirt;turf,left,gallop,JRA,active,2083,https://japanracing.jp/tokyo',
      'nakayama,Nakayama Racecourse,中山競馬場,JP,Chiba,Asia/Tokyo,35.72556,139.9625,dirt;turf,right,gallop,JRA,active,1840,https://japanracing.jp/nakayama',
      'turfway-park,Turfway Park,,US,Kentucky,America/Kentucky/Louisville,39.008,-84.633,dirt;turf;synthetic,left,gallop,US,active,1609,https://example.com/turfway',
      'churchill-downs,Churchill Downs,,US,Kentucky,America/Kentucky/Louisville,38.20294,-85.77003,dirt;turf,left,gallop,US,active,1609,https://www.kentuckyderby.com',
    ].join('\n') + '\n',
  );
  writeFile(
    dir,
    'seasons/2027/jra-graded.csv',
    [
      RACES_HEADER,
      'tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/2027',
      'arima-kinen,Arima Kinen,有馬記念,nakayama,2027-12-26,confirmed,G1,,turf,2500,false,15:40,https://jra.jp/2027',
    ].join('\n') + '\n',
  );
  writeFile(
    dir,
    'seasons/2027/us-graded.csv',
    [
      RACES_HEADER,
      'kentucky-derby,Kentucky Derby,,churchill-downs,2027-05-01,confirmed,G1,,dirt,2012,false,18:57,https://www.kentuckyderby.com/tickets/2027/',
      'jeff-ruby-steaks,Jeff Ruby Steaks,,turfway-park,2027-03-20,confirmed,G3,,synthetic,1811,false,,https://example.com/jeff-ruby',
    ].join('\n') + '\n',
  );
  writeFile(
    dir,
    'seasons/2027/us-listed.csv',
    [
      RACES_HEADER,
      'winter-synthetic-stakes,Winter Synthetic Stakes,,turfway-park,2027-02-14,tentative,L,,synthetic,1609,false,,https://example.com/winter-synthetic',
    ].join('\n') + '\n',
  );
  writeFile(
    dir,
    'horses.csv',
    [
      HORSES_HEADER,
      'deep-impact,Deep Impact,ディープインパクト,JP,2002,horse,14,12,,false,true,diamond,#1d4ed8,#facc15,https://en.wikipedia.org/wiki/Deep_Impact_(horse)',
      'active-star,Active Star,,US,2023,mare,5,4,2026-12-01,true,false,hoop,#14553a,#ffffff,https://example.com/active-star',
    ].join('\n') + '\n',
  );
  writeFile(
    dir,
    'horse-titles.csv',
    [
      TITLES_HEADER,
      'deep-impact,Japanese Triple Crown,中央競馬クラシック三冠,Tam quan Nhật Bản,2005',
    ].join('\n') + '\n',
  );
  writeFile(
    dir,
    'jockeys.csv',
    [
      JOCKEYS_HEADER,
      'yutaka-take,Yutaka Take,武豊,JP,"Record-breaking rider.","記録を打ち立てた名手。","Tay nài phá nhiều kỷ lục.",https://en.wikipedia.org/wiki/Yutaka_Take',
    ].join('\n') + '\n',
  );
  writeFile(
    dir,
    'horse-jockeys.csv',
    [HORSE_JOCKEYS_HEADER, 'deep-impact,yutaka-take'].join('\n') + '\n',
  );
  writeFile(
    dir,
    'venue-events.csv',
    [
      EVENTS_HEADER,
      'tokyo,1933,,founding,"Opening day","開場","Khai trương","Tokyo Racecourse opened in 1933.","1933年に開場しました。","Trường đua Tokyo mở năm 1933.","Tokyo Racecourse opened in Fuchu.","府中に開場しました。","Khai trương tại Fuchu.",true,deep-impact,https://en.wikipedia.org/wiki/Tokyo_Racecourse',
    ].join('\n') + '\n',
  );
  writeFile(
    dir,
    'venue-events-us.csv',
    [
      EVENTS_HEADER,
      'churchill-downs,1875,,founding,"First Derby","第1回ダービー","Kỳ Derby đầu","First Derby ran in 1875.","1875年に第1回が開催されました。","Kỳ đầu diễn ra năm 1875.","Churchill Downs opened with the Derby.","ダービーと共に開場しました。","Khai trương cùng Derby.",true,active-star,https://en.wikipedia.org/wiki/Churchill_Downs',
    ].join('\n') + '\n',
  );
}

function runImportProcess(
  dir: string,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      ['--import', './scripts/ts-loader.mjs', 'src/importer/cli.ts', 'import', '--dir', dir],
      {
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          DATABASE_URL: TEST_DATABASE_URL,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });
  });
}

async function countAllTables(db: Db) {
  return {
    venues: (await db.select({ id: venues.id }).from(venues)).length,
    stands: (await db.select({ id: stands.id }).from(stands)).length,
    raceDays: (await db.select({ id: raceDays.id }).from(raceDays)).length,
    raceDayStands: (await db.select({ id: raceDayStands.id }).from(raceDayStands)).length,
    raceSeries: (await db.select({ id: raceSeries.id }).from(raceSeries)).length,
    races: (await db.select({ id: races.id }).from(races)).length,
    horses: (await db.select({ id: horses.id }).from(horses)).length,
    horseTitles: (await db.select({ id: horseTitles.id }).from(horseTitles)).length,
    jockeys: (await db.select({ id: jockeys.id }).from(jockeys)).length,
    horseJockeys: (await db.select({ horseId: horseJockeys.horseId }).from(horseJockeys)).length,
    venueEvents: (await db.select({ id: venueEvents.id }).from(venueEvents)).length,
    venueEventHorses: (
      await db.select({ eventId: venueEventHorses.eventId }).from(venueEventHorses)
    ).length,
    imports: (await db.select({ id: imports.id }).from(imports)).length,
  };
}

describe('importer on real PostgreSQL', () => {
  let pool: pg.Pool;
  let db: Db;
  const tempDirs: string[] = [];

  beforeAll(async () => {
    await runMigrations(TEST_DATABASE_URL);
    await runMigrations(TEST_DATABASE_URL);
    pool = new pg.Pool({ connectionString: TEST_DATABASE_URL, connectionTimeoutMillis: 5000 });
    db = drizzle(pool, { schema, casing: 'snake_case' }) as unknown as Db;
  });

  beforeEach(async () => {
    await db.execute(sql`
      TRUNCATE TABLE
        imports,
        venue_event_horses,
        venue_events,
        horse_jockeys,
        horse_titles,
        jockeys,
        horses,
        race_day_stands,
        stands,
        races,
        race_days,
        race_series,
        venues
      RESTART IDENTITY CASCADE
    `);
  });

  afterAll(async () => {
    for (const d of tempDirs) {
      fs.rmSync(d, { recursive: true, force: true });
    }
    await pool.end();
  });

  function makeDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-pg-import-'));
    tempDirs.push(dir);
    seedFixtureDir(dir);
    return dir;
  }

  it('imports twice cleanly with zero changes on the second run', async () => {
    const dir = makeDir();
    const first = await importAll(db, dir, { write: true });
    expect(first.ok).toBe(true);
    const countsAfterFirst = await countAllTables(db);
    expect(countsAfterFirst.venues).toBe(4);
    expect(countsAfterFirst.races).toBe(5);
    expect(countsAfterFirst.venueEvents).toBe(2);

    const [turfway] = await db.select().from(venues).where(eq(venues.slug, 'turfway-park'));
    expect(turfway?.surface).toEqual(['dirt', 'turf', 'synthetic']);

    const second = await importAll(db, dir, { write: true });
    expect(second.ok).toBe(true);
    expect(
      second.files.every((f) => f.added === 0 && f.changed === 0 && f.missing.length === 0),
    ).toBe(true);
    const countsAfterSecond = await countAllTables(db);
    expect(countsAfterSecond.venues).toBe(countsAfterFirst.venues);
    expect(countsAfterSecond.races).toBe(countsAfterFirst.races);
    expect(countsAfterSecond.venueEvents).toBe(countsAfterFirst.venueEvents);
  });

  it('serializes two concurrent import processes safely via advisory lock', async () => {
    const dir = makeDir();
    const [p1, p2] = await Promise.all([runImportProcess(dir), runImportProcess(dir)]);

    expect(p1.code, `p1 stderr: ${p1.stderr}\nstdout: ${p1.stdout}`).toBe(0);
    expect(p2.code, `p2 stderr: ${p2.stderr}\nstdout: ${p2.stdout}`).toBe(0);
    expect(p1.stderr).toBe('');
    expect(p2.stderr).toBe('');

    const counts = await countAllTables(db);
    expect(counts.venues).toBe(4);
    expect(counts.stands).toBe(16);
    expect(counts.raceDays).toBe(5);
    expect(counts.races).toBe(5);
    expect(counts.horses).toBe(2);
    expect(counts.horseTitles).toBe(1);
    expect(counts.jockeys).toBe(1);
    expect(counts.horseJockeys).toBe(1);
    expect(counts.venueEvents).toBe(2);
    expect(counts.venueEventHorses).toBe(2);

    // 10 files × 2 runs = 20 log rows, all ok=true; one run added venues=4, the other added=0
    const venueLogs = await db
      .select()
      .from(imports)
      .where(eq(imports.file, 'venues.csv'));
    expect(venueLogs).toHaveLength(2);
    expect(venueLogs.every((l) => l.ok && l.missing === 0)).toBe(true);
    expect(venueLogs.map((l) => l.added).sort((a, b) => a - b)).toEqual([0, 4]);
    expect(venueLogs.every((l) => l.changed === 0)).toBe(true);
  });

  it('leaves no partial data when validation or a mid-transaction trigger fails', async () => {
    const badRefDir = makeDir();
    writeFile(
      badRefDir,
      'venue-events-us.csv',
      [
        EVENTS_HEADER,
        'missing-venue,1900,,founding,"Bad","不正","Lỗi","Summary.","要約。","Tóm tắt.","Body.","本文。","Nội dung.",false,,https://example.com/bad',
      ].join('\n') + '\n',
    );
    await expect(importAll(db, badRefDir, { write: true })).rejects.toThrow(/missing-venue/);
    const afterBadRef = await countAllTables(db);
    expect(Object.values(afterBadRef).every((n) => n === 0)).toBe(true);

    const dir = makeDir();
    const fnName = 'rr_test_abort_race_insert';
    const triggerName = 'rr_test_abort_race_trigger';
    await db.execute(sql`
      CREATE OR REPLACE FUNCTION ${sql.raw(fnName)}() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'simulated mid-import failure';
      END;
      $$ LANGUAGE plpgsql
    `);
    await db.execute(sql`
      CREATE TRIGGER ${sql.raw(triggerName)}
      BEFORE INSERT ON races
      FOR EACH ROW EXECUTE FUNCTION ${sql.raw(fnName)}()
    `);

    try {
      await expect(importAll(db, dir, { write: true })).rejects.toThrow(
        /simulated mid-import failure/,
      );
      const afterAbort = await countAllTables(db);
      expect(Object.values(afterAbort).every((n) => n === 0)).toBe(true);
    } finally {
      await db.execute(sql`DROP TRIGGER IF EXISTS ${sql.raw(triggerName)} ON races`);
      await db.execute(sql`DROP FUNCTION IF EXISTS ${sql.raw(fnName)}()`);
    }
  });

  it('preserves admin-edited stand prices and race day status across re-imports', async () => {
    const dir = makeDir();
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);

    const [day] = await db
      .select()
      .from(raceDays)
      .where(eq(raceDays.slug, 'nakayama-2027-12-26'));
    await db.update(raceDays).set({ status: 'closed' }).where(eq(raceDays.id, day!.id));
    await db
      .update(raceDayStands)
      .set({ priceMinor: 77000 })
      .where(eq(raceDayStands.raceDayId, day!.id));

    // Modify CSV metadata for the race on that day
    writeFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/2027',
        'arima-kinen,Arima Kinen (Grand Prix),有馬記念,nakayama,2027-12-26,tentative,G1,,turf,2500,false,15:35,https://jra.jp/2027',
      ].join('\n') + '\n',
    );

    const second = await importAll(db, dir, { write: true });
    expect(second.ok).toBe(true);

    const [updatedDay] = await db
      .select()
      .from(raceDays)
      .where(eq(raceDays.id, day!.id));
    expect(updatedDay?.status).toBe('closed');
    expect(updatedDay?.dateStatus).toBe('tentative');

    const prices = await db
      .select()
      .from(raceDayStands)
      .where(eq(raceDayStands.raceDayId, day!.id));
    expect(prices).toHaveLength(4);
    expect(prices.every((p) => p.priceMinor === 77000)).toBe(true);

    const [series] = await db
      .select()
      .from(raceSeries)
      .where(eq(raceSeries.slug, 'arima-kinen'));
    expect(series?.nameEn).toBe('Arima Kinen (Grand Prix)');
  });
});
