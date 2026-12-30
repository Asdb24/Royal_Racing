import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { runMigrations } from '@/db/migrate';
import * as schema from '@/db/schema';
import { raceDays, raceDayStands, raceSeries, races, stands, venues } from '@/db/schema';
import { getRaceDay, listRaces, projectSeason } from '@/modules/race-days';
import { requireTestDatabaseUrl } from './pg-test-fixtures';
import { importAll } from './plan';
import { RACES_HEADER, VENUES_HEADER, writeFixtureFile } from './test-fixtures';

const TEST_DATABASE_URL = requireTestDatabaseUrl();
const DATA_DIR = path.resolve(import.meta.dirname, '../../data');
const LOCAL_HEADER =
  'slug,name_en,name_ja,venue_slug,on_date,date_status,grade,pending_grade,local_grade,surface,distance_m,obstacle,start_local,source_url';

let pool: pg.Pool;
let db: Db;
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-pg-w2-'));
  tempDirs.push(dir);
  return dir;
}

async function cleanupExt(): Promise<void> {
  await db.execute(sql`DROP SCHEMA IF EXISTS rr_ext_test CASCADE`);
}

function makeBaneiCsv(count: number): string {
  const rows = [LOCAL_HEADER];
  for (let i = 1; i <= count; i++) {
    const day = new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10);
    rows.push(`b-${i},B ${i},番${i},obihiro,${day},tentative,,,BG2,dirt,200,false,,https://www.banei-keiba.or.jp`);
  }
  return rows.join('\n') + '\n';
}

beforeAll(async () => {
  await runMigrations(TEST_DATABASE_URL);
  pool = new pg.Pool({ connectionString: TEST_DATABASE_URL, connectionTimeoutMillis: 5000 });
  db = drizzle(pool, { schema, casing: 'snake_case' }) as unknown as Db;
});

beforeEach(async () => {
  await cleanupExt();
  await db.execute(sql`
    TRUNCATE TABLE
      imports, venue_event_horses, venue_events, horse_jockeys, horse_titles,
      jockeys, horses, race_day_stands, stands, races, race_days, race_series, venues
    RESTART IDENTITY CASCADE
  `);
});

afterAll(async () => {
  await cleanupExt();
  for (const d of tempDirs) fs.rmSync(d, { recursive: true, force: true });
  await pool.end();
});

async function assertDualVenues(database: Db): Promise<void> {
  const meadowlandsRaces = await database
    .select({
      discipline: races.discipline,
      venueDiscipline: venues.discipline,
      venueDisciplines: venues.disciplines,
    })
    .from(races)
    .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(eq(venues.slug, 'meadowlands'));
  expect(meadowlandsRaces).toHaveLength(54);
  expect(
    meadowlandsRaces.every(
      (r) =>
        r.discipline === 'harness' &&
        r.venueDiscipline === 'gallop' &&
        r.venueDisciplines.join(';') === 'gallop;harness',
    ),
  ).toBe(true);

  const dualVenues = await database
    .select({ slug: venues.slug, discipline: venues.discipline, disciplines: venues.disciplines })
    .from(venues)
    .where(sql`cardinality(${venues.disciplines}) > 1`);
  expect(dualVenues.sort((a, b) => a.slug.localeCompare(b.slug))).toEqual([
    { slug: 'cal-expo', discipline: 'gallop', disciplines: ['gallop', 'harness'] },
    { slug: 'hawthorne', discipline: 'gallop', disciplines: ['gallop', 'harness'] },
    { slug: 'meadowlands', discipline: 'gallop', disciplines: ['gallop', 'harness'] },
  ]);
}

describe('item 1 & 2 & 3: real 2027 wave 2 dataset on PostgreSQL', () => {
  it('imports 1197 races with Oguri Cap Kinen once, dual-discipline venues, and stands/prices', async () => {
    const first = await importAll(db, DATA_DIR, { write: true });
    expect(first.ok).toBe(true);
    const second = await importAll(db, DATA_DIR, { write: true });
    expect(second.ok).toBe(true);
    expect(second.files.every((f) => f.added === 0 && f.changed === 0 && f.missing.length === 0)).toBe(true);

    expect(await db.select({ id: races.id }).from(races)).toHaveLength(1197);
    expect(await db.select({ id: stands.id }).from(stands)).toHaveLength(624);

    const oguri = await db
      .select({
        sourceGroup: races.sourceGroup,
        grade: races.grade,
        localGrade: races.localGrade,
        venue: venues.slug,
        onDate: raceDays.onDate,
        sourceUrl: races.sourceUrl,
      })
      .from(races)
      .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
      .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
      .innerJoin(venues, eq(raceDays.venueId, venues.id))
      .where(and(eq(races.season, 2027), eq(raceSeries.slug, 'oguri-cap-kinen')));
    expect(oguri).toEqual([
      {
        sourceGroup: 'nar-dirt',
        grade: null,
        localGrade: null,
        venue: 'kasamatsu',
        onDate: '2027-05-27',
        sourceUrl: 'https://www.jra.go.jp/keiba/program/2027/pdf/bangumi/kouryu.pdf',
      },
    ]);

    await assertDualVenues(db);

    const featured = await db
      .select({
        slug: raceSeries.slug,
        featuredRank: raceSeries.featuredRank,
        dateRule: raceSeries.dateRule,
      })
      .from(raceSeries)
      .where(sql`${raceSeries.featuredRank} IS NOT NULL OR ${raceSeries.dateRule} IS NOT NULL`)
      .orderBy(raceSeries.slug);
    expect(featured).toEqual([
      { slug: 'arima-kinen', featuredRank: 4, dateRule: null },
      { slug: 'belmont-stakes', featuredRank: 3, dateRule: 'offset-from-anchor' },
      { slug: 'kentucky-derby', featuredRank: 1, dateRule: 'first-sat-may' },
      { slug: 'kentucky-oaks', featuredRank: null, dateRule: 'day-before-first-sat-may' },
      { slug: 'preakness-stakes', featuredRank: null, dateRule: 'offset-from-anchor' },
      { slug: 'tokyo-yushun', featuredRank: 2, dateRule: null },
    ]);

    const ungraded = await listRaces(db, { grade: 'ungraded', page: 1 }, { now: new Date('2027-01-01T00:00:00Z') });
    expect(ungraded.total).toBe(332);

    const proj1 = await projectSeason(db, 2027, 2028);
    expect(proj1.created).toBe(1197);
    const proj2 = await projectSeason(db, 2027, 2028);
    expect(proj2.created).toBe(0);
  }, 60_000);
});

describe('item 1 & 2: grade ordering and duplicate slug rejection on PostgreSQL', () => {
  it('orders G1 < G2 < G3 < L < null and rejects duplicate (slug, season) across files', async () => {
    const dir = makeTempDir();
    writeFixtureFile(
      dir,
      'venues.csv',
      [
        VENUES_HEADER,
        'tokyo,Tokyo,東京競馬場,JP,Tokyo,Asia/Tokyo,35.662,139.485,dirt;turf,left,gallop,JRA,active,2083,https://jra.jp/t',
      ].join('\n') + '\n',
    );
    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'g-l,Listed,L,tokyo,2027-05-30,confirmed,L,,turf,1800,false,,https://jra.jp/l',
        'g-1,G1,G1,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,,https://jra.jp/1',
      ].join('\n') + '\n',
    );
    writeFixtureFile(
      dir,
      'seasons/2027/nar-local.csv',
      [
        LOCAL_HEADER,
        'g-null,Null,無格,tokyo,2027-05-30,confirmed,,,BG1,dirt,1600,false,,https://jra.jp/n',
      ].join('\n') + '\n',
    );
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);
    expect((await getRaceDay(db, 'tokyo-2027-05-30'))?.races.map((r) => r.slug)).toEqual(['g-1', 'g-l', 'g-null']);

    writeFixtureFile(
      dir,
      'seasons/2027/nar-dirt.csv',
      [
        LOCAL_HEADER,
        'g-null,Dup,重複,tokyo,2027-05-30,confirmed,,,BG1,dirt,1600,false,,https://jra.jp/n',
      ].join('\n') + '\n',
    );
    await expect(importAll(db, dir, { write: true })).rejects.toThrow(/g-null[\s\S]*2027/);
  });
});

function seedRetireSafetyDir(dir: string): void {
  writeFixtureFile(
    dir,
    'venues.csv',
    [
      VENUES_HEADER,
      'obihiro,Obihiro,帯広競馬場,JP,Hokkaido,Asia/Tokyo,42.922,143.164,dirt,straight,banei,NAR,active,200,https://www.banei-keiba.or.jp',
      'tokyo,Tokyo,東京競馬場,JP,Tokyo,Asia/Tokyo,35.662,139.485,dirt;turf,left,gallop,JRA,active,2083,https://jra.jp/t',
    ].join('\n') + '\n',
  );
  writeFixtureFile(dir, 'seasons/2027/banei.csv', makeBaneiCsv(27));
  writeFixtureFile(
    dir,
    'seasons/2027/jra-graded.csv',
    [
      RACES_HEADER,
      't-main,Main,主,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,,https://jra.jp/m',
      't-sub,Sub,副,tokyo,2027-05-30,confirmed,G2,,turf,2000,false,,https://jra.jp/s',
    ].join('\n') + '\n',
  );
}

async function createTicketRefsForDay(database: Db, daySlug: string): Promise<void> {
  const [day] = await database.select().from(raceDays).where(eq(raceDays.slug, daySlug));
  const [stand] = await database.select().from(raceDayStands).where(eq(raceDayStands.raceDayId, day!.id));
  await database.execute(sql`CREATE SCHEMA rr_ext_test`);
  await database.execute(sql`
    CREATE TABLE rr_ext_test.tickets (
      id serial PRIMARY KEY,
      race_day_id int REFERENCES public.race_days(id),
      race_day_stand_id int REFERENCES public.race_day_stands(id)
    )
  `);
  await database.execute(sql`
    INSERT INTO rr_ext_test.tickets (race_day_id, race_day_stand_id)
    VALUES (${day!.id}, ${stand!.id})
  `);
}

describe('item 4: retire safety rails on PostgreSQL', () => {
  it('blocks header-only mass retire unless --max-retire is passed, and protects ticketed day main race', async () => {
    const dir = makeTempDir();
    seedRetireSafetyDir(dir);
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);

    writeFixtureFile(dir, 'seasons/2027/banei.csv', `${LOCAL_HEADER}\n`);
    expect((await importAll(db, dir, { write: true, retireMissing: true })).ok).toBe(false);
    expect(await db.select({ id: races.id }).from(races)).toHaveLength(29);
    expect((await importAll(db, dir, { write: true, retireMissing: true, maxRetire: 27 })).ok).toBe(true);
    expect(await db.select({ id: races.id }).from(races)).toHaveLength(2);

    await createTicketRefsForDay(db, 'tokyo-2027-05-30');
    writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [RACES_HEADER, 't-sub,Sub,副,tokyo,2027-05-30,confirmed,G2,,turf,2000,false,,https://jra.jp/s'].join('\n') + '\n');
    const mainBlocked = await importAll(db, dir, { write: true, retireMissing: true });
    expect(mainBlocked.ok).toBe(false);
    expect(mainBlocked.blocked?.[0]).toMatchObject({
      code: 'RETIRE_MAIN_RACE_REFERENCED',
      raceDaySlug: 'tokyo-2027-05-30',
    });
    expect(await db.select({ id: races.id }).from(races)).toHaveLength(2);

    writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [RACES_HEADER, 't-main,Main,主,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,,https://jra.jp/m'].join('\n') + '\n');
    expect((await importAll(db, dir, { write: true, retireMissing: true })).ok).toBe(true);
    expect(await db.select({ id: races.id }).from(races)).toHaveLength(1);
  });
});
