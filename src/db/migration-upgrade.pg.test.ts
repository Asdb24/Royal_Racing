import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readCsv } from '@/importer/csv';
import { importAll } from '@/importer/plan';
import { queryRows, type Db } from './client';
import * as schema from './schema';
import { assertSafeTestDbName } from './testing-pg';

const DATA_DIR = path.resolve(import.meta.dirname, '../../data');
const FULL_MIGRATIONS = path.resolve(import.meta.dirname, '../../drizzle');
const raceRow = z.looseObject({ venue_slug: z.string(), on_date: z.string() });

function csvRaceRows() {
  const root = path.join(DATA_DIR, 'seasons');
  return fs
    .readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.csv'))
    .flatMap((file) => readCsv(fs.readFileSync(path.join(root, file), 'utf8'), raceRow, file));
}

function csvRaceDayCount(): number {
  return new Set(csvRaceRows().map((r) => `${r.venue_slug}|${r.on_date}`)).size;
}

const CONTENT_TABLES = [
  'venues',
  'stands',
  'race_series',
  'race_days',
  'races',
  'race_day_stands',
  'horses',
  'horse_titles',
  'jockeys',
  'horse_jockeys',
  'venue_events',
  'venue_event_horses',
  'imports',
] as const;

const createdDbs: string[] = [];
const tempDirs: string[] = [];

function adminUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) throw new Error('TEST_DATABASE_URL is required for PostgreSQL tests');
  return raw;
}

function dbUrlFor(name: string): string {
  const u = new URL(adminUrl());
  u.pathname = `/${name}`;
  return u.toString();
}

async function withAdmin(fn: (client: pg.Client) => Promise<void>) {
  const client = new pg.Client({ connectionString: adminUrl(), connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    await fn(client);
  } finally {
    await client.end();
  }
}

async function makeTempDb(): Promise<string> {
  const name = `rr_test_${crypto.randomBytes(6).toString('hex')}`;
  assertSafeTestDbName(name);
  await withAdmin(async (c) => {
    await c.query(`CREATE DATABASE "${name}"`);
  });
  createdDbs.push(name);
  return name;
}

function buildMigrationsUpTo0002(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-mig-0002-'));
  tempDirs.push(dir);
  fs.mkdirSync(path.join(dir, 'meta'), { recursive: true });
  const journal = JSON.parse(
    fs.readFileSync(path.join(FULL_MIGRATIONS, 'meta/_journal.json'), 'utf8'),
  ) as { version: string; dialect: string; entries: Array<{ idx: number; tag: string }> };
  const kept = journal.entries.filter((e) => e.idx <= 2);
  fs.writeFileSync(path.join(dir, 'meta/_journal.json'), JSON.stringify({ ...journal, entries: kept }, null, 2));
  for (const entry of kept) {
    fs.copyFileSync(path.join(FULL_MIGRATIONS, `${entry.tag}.sql`), path.join(dir, `${entry.tag}.sql`));
    fs.copyFileSync(
      path.join(FULL_MIGRATIONS, `meta/${String(entry.idx).padStart(4, '0')}_snapshot.json`),
      path.join(dir, `meta/${String(entry.idx).padStart(4, '0')}_snapshot.json`),
    );
  }
  return dir;
}

async function countTables(pool: pg.Pool): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const table of CONTENT_TABLES) {
    const res = await pool.query(`SELECT count(*)::int AS c FROM "${table}"`);
    out[table] = Number(res.rows[0]!.c);
  }
  return out;
}

async function copyAllContentRows(srcPool: pg.Pool, dstPool: pg.Pool): Promise<void> {
  const client = await dstPool.connect();
  try {
    await client.query('BEGIN');
    for (const table of CONTENT_TABLES) {
      const colRes = await client.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1 AND is_generated = 'NEVER'
         ORDER BY ordinal_position`,
        [table],
      );
      const cols = colRes.rows.map((r) => r.column_name);
      const colList = cols.map((c) => `"${c}"`).join(', ');
      const data = await srcPool.query(`SELECT ${colList} FROM "${table}"`);
      if (data.rows.length === 0) continue;
      for (const row of data.rows) {
        const vals = cols.map((c) => row[c]);
        const placeholders = cols.map((_, idx) => `$${idx + 1}`).join(', ');
        await client.query(
          `INSERT INTO "${table}" (${colList}) OVERRIDING SYSTEM VALUE VALUES (${placeholders})`,
          vals,
        );
      }
      if (cols.includes('id')) {
        await client.query(
          `SELECT setval(pg_get_serial_sequence($1, 'id'), COALESCE((SELECT max(id) FROM "${table}"), 1), true)`,
          [table],
        );
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

afterAll(async () => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  for (const name of createdDbs.splice(0)) {
    assertSafeTestDbName(name);
    await withAdmin(async (c) => {
      await c.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    });
  }
});

describe('migration upgrade from populated 0002 database', () => {
  it('upgrades from 0002 with all real data intact and backfills composite FK columns', async () => {
    const srcName = await makeTempDb();
    const dstName = await makeTempDb();
    const srcPool = new pg.Pool({ connectionString: dbUrlFor(srcName), max: 5 });
    const dstPool = new pg.Pool({ connectionString: dbUrlFor(dstName), max: 5 });
    try {
      const srcDb = drizzle(srcPool, { schema, casing: 'snake_case' });
      await migrate(srcDb, { migrationsFolder: FULL_MIGRATIONS });
      const report = await importAll(srcDb as unknown as Db, DATA_DIR, { write: true });
      expect(report.ok).toBe(true);

      const mig0002 = buildMigrationsUpTo0002();
      const dstDb = drizzle(dstPool, { schema, casing: 'snake_case' });
      await migrate(dstDb, { migrationsFolder: mig0002 });
      await copyAllContentRows(srcPool, dstPool);

      const beforeCounts = await countTables(dstPool);
      expect(beforeCounts.venues).toBeGreaterThan(100);
      expect(beforeCounts.stands).toBeGreaterThan(beforeCounts.venues!);
      expect(beforeCounts.race_days).toBe(csvRaceDayCount());
      expect(beforeCounts.races).toBe(csvRaceRows().length);
      expect(beforeCounts.race_day_stands).toBeGreaterThan(0);

      await migrate(dstDb, { migrationsFolder: FULL_MIGRATIONS });

      expect(await countTables(dstPool)).toEqual(beforeCounts);
      const mismatched = await dstPool.query(`
        SELECT count(*)::int AS c
        FROM race_day_stands rds
        JOIN race_days rd ON rd.id = rds.race_day_id
        JOIN stands s ON s.id = rds.stand_id
        JOIN venues v ON v.id = rds.venue_id
        WHERE rds.venue_id <> rd.venue_id
           OR rds.venue_id <> s.venue_id
           OR rds.currency <> v.currency
      `);
      expect(Number(mismatched.rows[0]!.c)).toBe(0);

      const settingsRows = await queryRows<{ key: string }>(
        dstDb as unknown as Db,
        sql`SELECT key FROM settings ORDER BY key`,
      );
      expect(settingsRows.map((r) => r.key)).toEqual([
        'hold_extensions',
        'hold_minutes',
        'sales_close_minutes',
        'tickets_per_day',
      ]);

      const reimport = await importAll(dstDb as unknown as Db, DATA_DIR, { write: true });
      expect(reimport.ok).toBe(true);
      expect(reimport.files.every((f) => f.added === 0 && f.changed === 0 && f.missing.length === 0)).toBe(true);
    } finally {
      await srcPool.end();
      await dstPool.end();
    }
  }, 120_000);
});
