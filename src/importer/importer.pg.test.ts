import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { getRootErrorMessage } from '@/db/error';
import { runMigrations } from '@/db/migrate';
import * as schema from '@/db/schema';
import { imports, raceDays, raceDayStands, raceSeries, venues } from '@/db/schema';
import {
  countAllTables,
  requireTestDatabaseUrl,
  runImportProcess,
  seedPgFixtureDir,
} from './pg-test-fixtures';
import { importAll } from './plan';
import { EVENTS_HEADER, RACES_HEADER, writeFixtureFile } from './test-fixtures';

const TEST_DATABASE_URL = requireTestDatabaseUrl();

let pool: pg.Pool;
let db: Db;
const tempDirs: string[] = [];

function makeDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-pg-import-'));
  tempDirs.push(dir);
  seedPgFixtureDir(dir);
  return dir;
}

beforeAll(async () => {
  await runMigrations(TEST_DATABASE_URL);
  await runMigrations(TEST_DATABASE_URL);
  pool = new pg.Pool({ connectionString: TEST_DATABASE_URL, connectionTimeoutMillis: 5000 });
  db = drizzle(pool, { schema, casing: 'snake_case' }) as unknown as Db;
});

beforeEach(async () => {
  await db.execute(sql`
    TRUNCATE TABLE
      imports, venue_event_horses, venue_events, horse_jockeys, horse_titles,
      jockeys, horses, race_day_stands, stands, races, race_days, race_series, venues
    RESTART IDENTITY CASCADE
  `);
});

afterAll(async () => {
  for (const d of tempDirs) fs.rmSync(d, { recursive: true, force: true });
  await pool.end();
});

describe('importer idempotency and locking on real PostgreSQL', () => {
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
    expect(second.files.every((f) => f.added === 0 && f.changed === 0 && f.missing.length === 0)).toBe(true);
    expect(await countAllTables(db)).toEqual({
      ...countsAfterFirst,
      imports: countsAfterFirst.imports + second.files.length,
    });
  });

  it('serializes two concurrent import processes safely via advisory lock', async () => {
    const dir = makeDir();
    const [p1, p2] = await Promise.all([
      runImportProcess(TEST_DATABASE_URL, dir),
      runImportProcess(TEST_DATABASE_URL, dir),
    ]);
    expect(p1.code, `p1 stderr: ${p1.stderr}\nstdout: ${p1.stdout}`).toBe(0);
    expect(p2.code, `p2 stderr: ${p2.stderr}\nstdout: ${p2.stdout}`).toBe(0);
    expect(p1.stderr).toBe('');
    expect(p2.stderr).toBe('');

    const counts = await countAllTables(db);
    expect(counts).toMatchObject({
      venues: 4,
      stands: 16,
      raceDays: 5,
      races: 5,
      horses: 2,
      horseTitles: 1,
      jockeys: 1,
      horseJockeys: 1,
      venueEvents: 2,
      venueEventHorses: 2,
    });

    const venueLogs = await db.select().from(imports).where(eq(imports.file, 'venues.csv'));
    expect(venueLogs).toHaveLength(2);
    expect(venueLogs.every((l) => l.ok && l.missing === 0)).toBe(true);
    expect(venueLogs.map((l) => l.added).sort((a, b) => a - b)).toEqual([0, 4]);
    expect(venueLogs.every((l) => l.changed === 0)).toBe(true);
  });
});

describe('importer rollback on real PostgreSQL', () => {
  it('leaves no partial data when validation or a mid-transaction trigger fails', async () => {
    const badRefDir = makeDir();
    writeFixtureFile(
      badRefDir,
      'venue-events-us.csv',
      [
        EVENTS_HEADER,
        'missing-venue,1900,,founding,"Bad","不正","Lỗi","Summary.","要約。","Tóm tắt.","Body.","本文。","Nội dung.",false,,https://example.com/bad',
      ].join('\n') + '\n',
    );
    await expect(importAll(db, badRefDir, { write: true })).rejects.toThrow(/missing-venue/);
    expect(Object.values(await countAllTables(db)).every((n) => n === 0)).toBe(true);

    const dir = makeDir();
    const fnName = 'rr_test_abort_race_insert';
    const triggerName = 'rr_test_abort_race_trigger';
    await db.execute(sql`
      CREATE OR REPLACE FUNCTION ${sql.raw(fnName)}() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'simulated mid-import failure'; END;
      $$ LANGUAGE plpgsql
    `);
    await db.execute(sql`
      CREATE TRIGGER ${sql.raw(triggerName)}
      BEFORE INSERT ON races FOR EACH ROW EXECUTE FUNCTION ${sql.raw(fnName)}()
    `);
    try {
      let caught: unknown;
      try {
        await importAll(db, dir, { write: true });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeDefined();
      expect(getRootErrorMessage(caught)).toMatch(/simulated mid-import failure/);
      expect(Object.values(await countAllTables(db)).every((n) => n === 0)).toBe(true);
    } finally {
      await db.execute(sql`DROP TRIGGER IF EXISTS ${sql.raw(triggerName)} ON races`);
      await db.execute(sql`DROP FUNCTION IF EXISTS ${sql.raw(fnName)}()`);
    }
  });
});

describe('importer admin preservation on real PostgreSQL', () => {
  it('preserves admin-edited stand prices and race day status across re-imports', async () => {
    const dir = makeDir();
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);
    const [day] = await db.select().from(raceDays).where(eq(raceDays.slug, 'nakayama-2027-12-26'));
    await db.update(raceDays).set({ status: 'closed' }).where(eq(raceDays.id, day!.id));
    await db.update(raceDayStands).set({ priceMinor: 77000 }).where(eq(raceDayStands.raceDayId, day!.id));

    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/2027',
        'arima-kinen,Arima Kinen (Grand Prix),有馬記念,nakayama,2027-12-26,tentative,G1,,turf,2500,false,15:35,https://jra.jp/2027',
      ].join('\n') + '\n',
    );
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);

    const [updatedDay] = await db.select().from(raceDays).where(eq(raceDays.id, day!.id));
    expect(updatedDay?.status).toBe('closed');
    expect(updatedDay?.dateStatus).toBe('tentative');
    const prices = await db.select().from(raceDayStands).where(eq(raceDayStands.raceDayId, day!.id));
    expect(prices).toHaveLength(4);
    expect(prices.every((p) => p.priceMinor === 77000)).toBe(true);
    const [series] = await db.select().from(raceSeries).where(eq(raceSeries.slug, 'arima-kinen'));
    expect(series?.nameEn).toBe('Arima Kinen (Grand Prix)');
  });
});
