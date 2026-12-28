import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { runMigrations } from '@/db/migrate';
import * as schema from '@/db/schema';
import {
  horseJockeys,
  horses,
  horseTitles,
  imports,
  jockeys,
  raceDays,
  raceDayStands,
  races,
  raceSeries,
  stands,
  venueEventHorses,
  venueEvents,
  venues,
} from '@/db/schema';
import { projectSeason } from '@/modules/race-days';
import { requireTestDatabaseUrl, seedPgFixtureDir } from './pg-test-fixtures';
import { importAll } from './plan';
import {
  EVENTS_HEADER,
  HORSE_JOCKEYS_HEADER,
  HORSES_HEADER,
  JOCKEYS_HEADER,
  RACES_HEADER,
  TITLES_HEADER,
  VENUES_HEADER,
  writeFixtureFile,
} from './test-fixtures';

const TEST_DATABASE_URL = requireTestDatabaseUrl();
const DATA_DIR = path.resolve(import.meta.dirname, '../../data');

let pool: pg.Pool;
let db: Db;
const tempDirs: string[] = [];

function makeDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-pg-fix2-'));
  tempDirs.push(dir);
  seedPgFixtureDir(dir);
  return dir;
}

async function cleanupExternalTables(): Promise<void> {
  await db.execute(sql`DROP TABLE IF EXISTS rr_ext_public_refs`);
  await db.execute(sql`DROP SCHEMA IF EXISTS rr_ext_test CASCADE`);
}

function writeReducedRetireDir(dir: string): void {
  writeFixtureFile(
    dir,
    'venues.csv',
    [
      VENUES_HEADER,
      'tokyo,Tokyo Racecourse,東京競馬場,JP,Tokyo,Asia/Tokyo,35.6625,139.485,dirt;turf,left,gallop,JRA,active,2083,https://japanracing.jp/tokyo',
      'churchill-downs,Churchill Downs,,US,Kentucky,America/Kentucky/Louisville,38.20294,-85.77003,dirt;turf,left,gallop,US,active,1609,https://www.kentuckyderby.com',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    dir,
    'seasons/2027/jra-graded.csv',
    [
      RACES_HEADER,
      'tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/2027',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    dir,
    'seasons/2027/us-graded.csv',
    [
      RACES_HEADER,
      'kentucky-derby,Kentucky Derby,,churchill-downs,2027-05-01,confirmed,G1,,dirt,2012,false,18:57,https://www.kentuckyderby.com/tickets/2027/',
    ].join('\n') + '\n',
  );
  writeFixtureFile(dir, 'seasons/2027/us-listed.csv', `${RACES_HEADER}\n`);
  writeFixtureFile(
    dir,
    'horses.csv',
    [
      HORSES_HEADER,
      'deep-impact,Deep Impact,ディープインパクト,JP,2002,horse,14,12,,false,true,diamond,#1d4ed8,#facc15,https://en.wikipedia.org/wiki/Deep_Impact_(horse)',
    ].join('\n') + '\n',
  );
  writeFixtureFile(dir, 'horse-titles.csv', `${TITLES_HEADER}\n`);
  writeFixtureFile(dir, 'jockeys.csv', `${JOCKEYS_HEADER}\n`);
  writeFixtureFile(dir, 'horse-jockeys.csv', `${HORSE_JOCKEYS_HEADER}\n`);
  writeFixtureFile(
    dir,
    'venue-events.csv',
    [
      EVENTS_HEADER,
      'tokyo,1933,,founding,"Opening day renamed","開場","Khai trương","Tokyo Racecourse opened in 1933.","1933年に開場しました。","Trường đua Tokyo mở năm 1933.","Tokyo Racecourse opened in Fuchu.","府中に開場しました。","Khai trương tại Fuchu.",true,deep-impact,https://en.wikipedia.org/wiki/Tokyo_Racecourse',
    ].join('\n') + '\n',
  );
  writeFixtureFile(dir, 'venue-events-us.csv', `${EVENTS_HEADER}\n`);
}

function writeBlockedRetireDir(dir: string): void {
  writeFixtureFile(
    dir,
    'seasons/2027/jra-graded.csv',
    [
      RACES_HEADER,
      'tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-05-30,confirmed,G1,,turf,2600,false,15:40,https://jra.jp/2027',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    dir,
    'seasons/2027/us-graded.csv',
    [
      RACES_HEADER,
      'kentucky-derby,Kentucky Derby,,churchill-downs,2027-05-01,confirmed,G1,,dirt,2012,false,18:57,https://www.kentuckyderby.com/tickets/2027/',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    dir,
    'horses.csv',
    [
      HORSES_HEADER,
      'deep-impact,Deep Impact,ディープインパクト,JP,2002,horse,14,12,,false,true,diamond,#1d4ed8,#facc15,https://en.wikipedia.org/wiki/Deep_Impact_(horse)',
    ].join('\n') + '\n',
  );
  writeFixtureFile(dir, 'venue-events-us.csv', `${EVENTS_HEADER}\n`);
}

async function seedExternalRefTables(): Promise<void> {
  const [arimaDay] = await db.select().from(raceDays).where(eq(raceDays.slug, 'nakayama-2027-12-26'));
  const [arimaStand] = await db.select().from(raceDayStands).where(eq(raceDayStands.raceDayId, arimaDay!.id));
  const [activeStar] = await db.select().from(horses).where(eq(horses.slug, 'active-star'));
  const [cdEvent] = await db.select().from(venueEvents).where(eq(venueEvents.titleEn, 'First Derby'));
  const [jeffRace] = await db
    .select({ id: races.id })
    .from(races)
    .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
    .where(eq(raceSeries.slug, 'jeff-ruby-steaks'));

  await db.execute(sql`CREATE SCHEMA rr_ext_test`);
  await db.execute(sql`
    CREATE TABLE rr_ext_test.tickets (
      id serial PRIMARY KEY,
      race_day_id int REFERENCES public.race_days(id),
      race_day_stand_id int REFERENCES public.race_day_stands(id),
      venue_slug text REFERENCES public.venues(slug)
    )
  `);
  await db.execute(sql`
    INSERT INTO rr_ext_test.tickets (race_day_id, race_day_stand_id, venue_slug)
    VALUES (${arimaDay!.id}, ${arimaStand!.id}, 'nakayama')
  `);
  await db.execute(sql`
    CREATE TABLE rr_ext_public_refs (
      id serial PRIMARY KEY,
      race_id int REFERENCES races(id),
      horse_id int REFERENCES horses(id),
      event_id int REFERENCES venue_events(id)
    )
  `);
  await db.execute(sql`
    INSERT INTO rr_ext_public_refs (race_id, horse_id, event_id)
    VALUES (${jeffRace!.id}, ${activeStar!.id}, ${cdEvent!.id})
  `);
}

beforeAll(async () => {
  await runMigrations(TEST_DATABASE_URL);
  pool = new pg.Pool({ connectionString: TEST_DATABASE_URL, connectionTimeoutMillis: 5000 });
  db = drizzle(pool, { schema, casing: 'snake_case' }) as unknown as Db;
});

beforeEach(async () => {
  await cleanupExternalTables();
  await db.execute(sql`
    TRUNCATE TABLE
      imports, venue_event_horses, venue_events, horse_jockeys, horse_titles,
      jockeys, horses, race_day_stands, stands, races, race_days, race_series, venues
    RESTART IDENTITY CASCADE
  `);
});

afterAll(async () => {
  await cleanupExternalTables();
  for (const d of tempDirs) fs.rmSync(d, { recursive: true, force: true });
  await pool.end();
});

describe('item 1: race_days.date_status transitions on real PostgreSQL', () => {
  it('keeps mixed days confirmed across import and projection, and reverts when last confirmed leaves', async () => {
    const dir = makeDir();
    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'tokyo-yushun,Tokyo Yushun,東京優駿（日本ダービー）,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/2027',
        'meguro-kinen,Meguro Kinen,目黒記念,tokyo,2027-05-30,tentative,G2,,turf,2500,false,16:55,https://jra.jp/2027',
      ].join('\n') + '\n',
    );
    writeFixtureFile(
      dir,
      'seasons/2028/jra-graded.csv',
      [
        RACES_HEADER,
        'tokyo-yushun,Tokyo Yushun,東京優駿（日本ダービー）,tokyo,2028-05-28,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/2028',
      ].join('\n') + '\n',
    );
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);
    expect((await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2027-05-30')))[0]?.dateStatus).toBe('confirmed');

    await projectSeason(db, 2027, 2028);
    expect((await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2028-05-28')))[0]?.dateStatus).toBe('confirmed');
    const [meguro28] = await db
      .select({ dateStatus: races.dateStatus })
      .from(races)
      .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
      .where(and(eq(raceSeries.slug, 'meguro-kinen'), eq(races.season, 2028)));
    expect(meguro28?.dateStatus).toBe('tentative');

    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'meguro-kinen,Meguro Kinen,目黒記念,tokyo,2027-05-30,tentative,G2,,turf,2500,false,16:55,https://jra.jp/2027',
      ].join('\n') + '\n',
    );
    expect((await importAll(db, dir, { write: true, retireMissing: true })).ok).toBe(true);
    expect((await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2027-05-30')))[0]?.dateStatus).toBe('tentative');
  });
});

describe('item 1: real 2027 dataset date_status on PostgreSQL', () => {
  it('has zero tentative 2027 race days with confirmed races and confirmed Derby day', async () => {
    expect((await importAll(db, DATA_DIR, { write: true })).ok).toBe(true);
    const tentativeDays = await db
      .select({ id: raceDays.id })
      .from(raceDays)
      .where(eq(raceDays.dateStatus, 'tentative'));
    expect(tentativeDays.length).toBeGreaterThan(0);

    const bad = await db
      .select({ id: races.id })
      .from(races)
      .where(and(inArray(races.raceDayId, tentativeDays.map((d) => d.id)), eq(races.dateStatus, 'confirmed')));
    expect(bad).toHaveLength(0);

    const [derbyDay] = await db.select().from(raceDays).where(eq(raceDays.slug, 'churchill-downs-2027-05-01'));
    expect(derbyDay?.dateStatus).toBe('confirmed');
    const derbyDayRaces = await db.select({ dateStatus: races.dateStatus }).from(races).where(eq(races.raceDayId, derbyDay!.id));
    expect(derbyDayRaces.filter((r) => r.dateStatus === 'confirmed')).toHaveLength(1);
    expect(derbyDayRaces.filter((r) => r.dateStatus === 'tentative')).toHaveLength(8);
  });
});

describe('item 2: --retire-missing success on real PostgreSQL', () => {
  it('retires unreferenced races, venues, catalog rows, and renamed venue_events cleanly', async () => {
    const dir = makeDir();
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);
    writeReducedRetireDir(dir);

    const rep = await importAll(db, dir, { write: true, retireMissing: true });
    expect(rep.ok).toBe(true);
    expect(rep.files.find((f) => f.file === 'venues.csv')?.retired).toEqual(['nakayama', 'turfway-park']);
    expect(rep.files.find((f) => f.file === 'venue-events.csv')?.retired).toEqual(['tokyo|1933|Opening day']);
    expect(await db.select().from(venues)).toHaveLength(2);
    expect(await db.select().from(stands)).toHaveLength(8);
    expect(await db.select().from(races)).toHaveLength(2);
    expect(await db.select().from(horses)).toHaveLength(1);
    expect(await db.select().from(horseTitles)).toHaveLength(0);
    expect(await db.select().from(jockeys)).toHaveLength(0);
    expect(await db.select().from(horseJockeys)).toHaveLength(0);
    expect(await db.select().from(venueEvents)).toHaveLength(1);
    expect(await db.select().from(venueEventHorses)).toHaveLength(1);
  });
});

describe('item 2: --retire-missing rollback on real PostgreSQL', () => {
  it('aborts entire transaction when external public and cross-schema tables reference retired rows', async () => {
    const dir = makeDir();
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);
    await seedExternalRefTables();

    try {
      writeBlockedRetireDir(dir);
      const rep = await importAll(db, dir, { write: true, retireMissing: true });
      expect(rep.ok).toBe(false);
      expect(rep.blocked?.some((b) => b.key === 'arima-kinen' && b.referencedBy.some((r) => r.includes('rr_ext_test.tickets')))).toBe(true);
      expect(rep.blocked?.some((b) => b.key === 'jeff-ruby-steaks' && b.referencedBy.some((r) => r.includes('rr_ext_public_refs')))).toBe(true);
      expect(rep.blocked?.some((b) => b.key === 'active-star')).toBe(true);
      expect(rep.blocked?.some((b) => b.key === 'churchill-downs|1875|First Derby')).toBe(true);
      expect(rep.files.every((f) => f.added === 0 && f.changed === 0)).toBe(true);

      const [yushun] = await db
        .select({ distanceM: races.distanceM })
        .from(races)
        .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
        .where(eq(raceSeries.slug, 'tokyo-yushun'));
      expect(yushun?.distanceM).toBe(2400);
      expect(await db.select().from(races)).toHaveLength(5);
      expect(await db.select().from(horses)).toHaveLength(2);
      expect(await db.select().from(venueEvents)).toHaveLength(2);

      const failedLogs = await db.select().from(imports).where(eq(imports.ok, false));
      expect(failedLogs.length).toBeGreaterThan(0);
      expect(failedLogs.every((l) => l.added === 0 && l.changed === 0)).toBe(true);
    } finally {
      await cleanupExternalTables();
    }
  });
});
