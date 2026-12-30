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
const CONTENT_TABLES = [
  'venues', 'stands', 'race_series', 'race_days', 'races', 'race_day_stands',
  'horses', 'horse_titles', 'jockeys', 'horse_jockeys', 'venue_events', 'venue_event_horses', 'imports',
] as const;

/** Races that a 0002 database could hold: graded, and from the source groups that existed then. */
const EARLY_RACES = "SELECT id, race_day_id FROM races WHERE grade IS NOT NULL AND source_group::text NOT IN ('nar-local', 'banei', 'us-harness')";
const EARLY_ROWS: Partial<Record<(typeof CONTENT_TABLES)[number], string>> = {
  races: `WHERE id IN (SELECT id FROM (${EARLY_RACES}) early)`,
  race_days: `WHERE id IN (SELECT race_day_id FROM (${EARLY_RACES}) early)`,
  race_day_stands: `WHERE race_day_id IN (SELECT race_day_id FROM (${EARLY_RACES}) early)`,
};

const createdDbs: string[] = [];
const tempDirs: string[] = [];

const adminUrl = () => {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) throw new Error('TEST_DATABASE_URL is required for PostgreSQL tests');
  return raw;
};
const dbUrlFor = (name: string) => {
  const u = new URL(adminUrl());
  u.pathname = `/${name}`;
  return u.toString();
};

function csvRaceRows() {
  const root = path.join(DATA_DIR, 'seasons');
  return fs
    .readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.csv'))
    .flatMap((f) => readCsv(fs.readFileSync(path.join(root, f), 'utf8'), raceRow, f));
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

function buildMigrationsUpTo(maxIdx: number): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `rr-mig-${maxIdx}-`));
  tempDirs.push(dir);
  fs.mkdirSync(path.join(dir, 'meta'), { recursive: true });
  const journal = JSON.parse(
    fs.readFileSync(path.join(FULL_MIGRATIONS, 'meta/_journal.json'), 'utf8'),
  ) as { version: string; dialect: string; entries: Array<{ idx: number; tag: string }> };
  const kept = journal.entries.filter((e) => e.idx <= maxIdx);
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
        `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND is_generated = 'NEVER' ORDER BY ordinal_position`,
        [table],
      );
      const cols = colRes.rows.map((r) => r.column_name);
      const colList = cols.map((c) => `"${c}"`).join(', ');
      const data = await srcPool.query(`SELECT ${colList} FROM "${table}" ${EARLY_ROWS[table] ?? ''}`);
      for (const row of data.rows) {
        const placeholders = cols.map((_, idx) => `$${idx + 1}`).join(', ');
        await client.query(
          `INSERT INTO "${table}" (${colList}) OVERRIDING SYSTEM VALUE VALUES (${placeholders})`,
          cols.map((c) => row[c]),
        );
      }
      if (cols.includes('id') && data.rows.length > 0) {
        await client.query(`SELECT setval(pg_get_serial_sequence($1, 'id'), COALESCE((SELECT max(id) FROM "${table}"), 1), true)`, [table]);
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

/** `venues.discipline` became a column generated from `disciplines` in 0008. */
async function seedOrders(pool: pg.Pool, era: 'before-0008' | 'since-0008' = 'before-0008'): Promise<void> {
  const [disciplineColumn, gallop] = era === 'before-0008'
    ? ['discipline', "'gallop'"]
    : ['disciplines', "ARRAY['gallop']::discipline[]"];
  await pool.query(`
    INSERT INTO venues (slug, name_en, country, region, timezone, lat, lng, surface, direction, ${disciplineColumn}, organiser, status, source_url)
    VALUES
      ('jp-v', 'Tokyo', 'JP', 'Tokyo', 'Asia/Tokyo', 35.66, 139.48, ARRAY['turf']::venue_surface[], 'left', ${gallop}, 'JRA', 'active', 'https://example.com/jp'),
      ('us-v', 'Churchill', 'US', 'Kentucky', 'America/Kentucky/Louisville', 38.20, -85.77, ARRAY['dirt']::venue_surface[], 'left', ${gallop}, 'US', 'active', 'https://example.com/us');
    INSERT INTO stands (venue_id, code, kind, capacity, covered, track_view) SELECT id, 'finish', 'reserved', 10, true, 'finish' FROM venues ORDER BY id;
    INSERT INTO seats (stand_id, block, row, number, type) SELECT id, 1, 'A', 1, 'standard' FROM stands ORDER BY id;
    INSERT INTO race_days (slug, venue_id, on_date, first_race_at, status, date_status) SELECT slug || '-2027-05-01', id, '2027-05-01', '2027-05-01T10:00:00Z', 'on_sale', 'confirmed' FROM venues ORDER BY id;
    INSERT INTO users (id, name, email, email_verified) VALUES ('u-old', 'Old Buyer', 'old@example.com', true);
  `);
  const days = await pool.query<{ id: number }>('SELECT id FROM race_days ORDER BY id');
  const seatRows = await pool.query<{ id: number; stand_id: number }>('SELECT id, stand_id FROM seats ORDER BY id');
  await pool.query(
    `INSERT INTO orders (code, user_id, race_day_id, status, currency, total_minor, locale, expires_at) VALUES ('RR23456789', 'u-old', $1, 'paid', 'JPY', 3000, 'ja', '2027-01-01T00:00:00Z'), ('RRABCDEFGH', 'u-old', $2, 'pending', 'USD', 12000, 'en', '2027-06-01T00:00:00Z')`,
    [days.rows[0]!.id, days.rows[1]!.id],
  );
  const ordRows = await pool.query<{ id: number }>('SELECT id FROM orders ORDER BY id');
  await pool.query(
    `INSERT INTO order_items (order_id, seat_id, stand_id, price_minor, currency) VALUES ($1, $2, $3, 3000, 'JPY'), ($4, $5, $6, 12000, 'USD')`,
    [ordRows.rows[0]!.id, seatRows.rows[0]!.id, seatRows.rows[0]!.stand_id, ordRows.rows[1]!.id, seatRows.rows[1]!.id, seatRows.rows[1]!.stand_id],
  );
  await pool.query(
    `INSERT INTO seat_claims (race_day_id, seat_id, user_id, order_id, state, expires_at) VALUES ($1, $2, 'u-old', $3, 'sold', NULL), ($4, $5, 'u-old', $6, 'held', '2027-06-01T00:00:00Z')`,
    [days.rows[0]!.id, seatRows.rows[0]!.id, ordRows.rows[0]!.id, days.rows[1]!.id, seatRows.rows[1]!.id, ordRows.rows[1]!.id],
  );
}

afterAll(async () => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  for (const name of createdDbs.splice(0)) {
    assertSafeTestDbName(name);
    await withAdmin(async (c) => {
      await c.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    });
  }
});

describe('migration upgrade from populated databases', () => {
  it('upgrades from 0002 with all real data intact and backfills composite FK columns', async () => {
    const srcPool = new pg.Pool({ connectionString: dbUrlFor(await makeTempDb()), max: 5 });
    const dstPool = new pg.Pool({ connectionString: dbUrlFor(await makeTempDb()), max: 5 });
    try {
      const srcDb = drizzle(srcPool, { schema, casing: 'snake_case' });
      await migrate(srcDb, { migrationsFolder: FULL_MIGRATIONS });
      expect((await importAll(srcDb as unknown as Db, DATA_DIR, { write: true })).ok).toBe(true);

      const dstDb = drizzle(dstPool, { schema, casing: 'snake_case' });
      await migrate(dstDb, { migrationsFolder: buildMigrationsUpTo(2) });
      await copyAllContentRows(srcPool, dstPool);
      const beforeCounts = await countTables(dstPool);
      const latestCounts = await countTables(srcPool);
      expect(latestCounts.race_days).toBe(new Set(csvRaceRows().map((r) => `${r.venue_slug}|${r.on_date}`)).size);
      expect(beforeCounts.races).toBeGreaterThan(700);
      expect(beforeCounts.races).toBeLessThan(latestCounts.races!);

      await migrate(dstDb, { migrationsFolder: FULL_MIGRATIONS });
      expect(await countTables(dstPool)).toEqual(beforeCounts);
      const settingsRows = await queryRows<{ key: string }>(dstDb as unknown as Db, sql`SELECT key FROM settings ORDER BY key`);
      expect(settingsRows.map((r) => r.key)).toEqual([
        'ballot_claim_hours', 'hold_extensions', 'hold_minutes', 'max_alerts_per_user', 'refund_policy',
        'sales_close_minutes', 'seller_info', 'tax_rate_jp_bps', 'tax_rate_us_bps',
        'tickets_per_day', 'transfer_expiry_hours', 'waitlist_offer_minutes',
      ]);
      const reimport = await importAll(dstDb as unknown as Db, DATA_DIR, { write: true });
      expect(reimport.ok).toBe(true);
      expect(reimport.files.every((f) => f.missing.length === 0)).toBe(true);
      const afterCounts = await countTables(dstPool);
      expect({ ...afterCounts, imports: 0 }).toEqual({ ...latestCounts, imports: 0 });
      const again = await importAll(dstDb as unknown as Db, DATA_DIR, { write: true });
      expect(again.files.every((f) => f.added === 0 && f.changed === 0 && f.missing.length === 0)).toBe(true);
    } finally {
      await srcPool.end();
      await dstPool.end();
    }
  }, 120_000);

  it('upgrades from populated 0005 database with existing orders intact and backfills phase 4 columns', async () => {
    const pool = new pg.Pool({ connectionString: dbUrlFor(await makeTempDb()), max: 5 });
    try {
      const db = drizzle(pool, { schema, casing: 'snake_case' });
      await migrate(db, { migrationsFolder: buildMigrationsUpTo(5) });
      await seedOrders(pool);
      await migrate(db, { migrationsFolder: FULL_MIGRATIONS });

      const upgraded = await pool.query('SELECT code, currency, total_minor, add_ons_minor, tax_rate_bps, billing FROM orders ORDER BY id');
      expect(upgraded.rows).toEqual([
        { code: 'RR23456789', currency: 'JPY', total_minor: 3000, add_ons_minor: 0, tax_rate_bps: 1000, billing: null },
        { code: 'RRABCDEFGH', currency: 'USD', total_minor: 12000, add_ons_minor: 0, tax_rate_bps: 600, billing: null },
      ]);
      expect((await pool.query('SELECT count(*)::int AS c FROM order_items')).rows[0].c).toBe(2);
      expect((await pool.query('SELECT count(*)::int AS c FROM seat_claims')).rows[0].c).toBe(2);
      const dayPolicies = await pool.query<{ refund_policy: unknown }>('SELECT refund_policy FROM race_days');
      for (const row of dayPolicies.rows) {
        expect(row.refund_policy).toEqual({ fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 });
      }
    } finally {
      await pool.end();
    }
  }, 60_000);
});

describe('migration upgrade from 0006 to 0007', () => {
  it('upgrades from populated 0006 database to 0007 preserving tickets and refunds with defaults', async () => {
    const pool = new pg.Pool({ connectionString: dbUrlFor(await makeTempDb()), max: 5 });
    try {
      const db = drizzle(pool, { schema, casing: 'snake_case' });
      await migrate(db, { migrationsFolder: buildMigrationsUpTo(6) });
      await seedOrders(pool);
      const [ord] = (await pool.query<{ id: number; race_day_id: number }>('SELECT id, race_day_id FROM orders ORDER BY id LIMIT 1')).rows;
      const [item] = (await pool.query<{ id: number; seat_id: number }>('SELECT id, seat_id FROM order_items WHERE order_id = $1', [ord!.id])).rows;
      const [pay] = (await pool.query<{ id: number }>(
        `INSERT INTO payments (order_id, gateway, gateway_ref, amount_minor, currency, status, paid_at) VALUES ($1, 'simulator', 'p0006', 3000, 'JPY', 'succeeded', now()) RETURNING id`,
        [ord!.id],
      )).rows;
      await pool.query(
        `INSERT INTO tickets (code, order_id, order_item_id, race_day_id, seat_id, holder_id, status) VALUES ('T23456789ABC', $1, $2, $3, $4, 'u-old', 'valid')`,
        [ord!.id, item!.id, ord!.race_day_id, item!.seat_id],
      );
      await pool.query(
        `INSERT INTO refunds (payment_id, order_id, amount_minor, reason, key, status) VALUES ($1, $2, 3000, 'admin', 'k0006', 'queued')`,
        [pay!.id, ord!.id],
      );

      await migrate(db, { migrationsFolder: FULL_MIGRATIONS });
      const [tRow] = (await pool.query('SELECT status, used_at FROM tickets')).rows;
      expect(tRow).toEqual({ status: 'valid', used_at: null });
      const [rRow] = (await pool.query('SELECT key, key_version, dispatch_count, failure_confirmed, previous_gateway_refs FROM refunds')).rows;
      expect(rRow).toEqual({
        key: 'k0006', key_version: 1, dispatch_count: 0, failure_confirmed: false, previous_gateway_refs: [],
      });
    } finally {
      await pool.end();
    }
  }, 60_000);
});

describe('migration upgrade from 0011 to 0012', () => {
  it('upgrades populated 0011 database to 0012 and enforces D-1, D-5, and composite currency FK', async () => {
    const pool = new pg.Pool({ connectionString: dbUrlFor(await makeTempDb()), max: 5 });
    try {
      const db = drizzle(pool, { schema, casing: 'snake_case' });
      await migrate(db, { migrationsFolder: buildMigrationsUpTo(11) });
      await pool.query(
        `INSERT INTO users (id, name, email, email_verified, role, locale) VALUES ('adm-ver', 'Admin', 'adm-ver@example.com', true, 'admin', 'en'), ('cust-1', 'Customer', 'cust1@example.com', true, 'customer', 'en')`,
      );
      await seedOrders(pool, 'since-0008');
      await pool.query(`UPDATE venues SET disciplines = ARRAY['harness']::discipline[] WHERE slug = 'us-v'`);
      await pool.query(
        `WITH series AS (INSERT INTO race_series (slug, name_en) SELECT slug, 'Opening Race' FROM race_days RETURNING id, slug)
         INSERT INTO races (series_id, race_day_id, season, distance_m, surface, source_group, source_url)
         SELECT s.id, rd.id, 2027, 1600, 'dirt', 'us-harness', 'https://example.com/race' FROM race_days rd JOIN series s ON s.slug = rd.slug`,
      );
      await migrate(db, { migrationsFolder: FULL_MIGRATIONS });

      const raceRows = await pool.query(
        'SELECT v.slug, r.discipline FROM races r JOIN race_days rd ON rd.id = r.race_day_id JOIN venues v ON v.id = rd.venue_id ORDER BY v.slug',
      );
      expect(raceRows.rows).toEqual([
        { slug: 'jp-v', discipline: 'gallop' },
        { slug: 'us-v', discipline: 'harness' },
      ]);

      await expect(
        pool.query(`UPDATE users SET email_verified = false WHERE id = 'adm-ver'`),
      ).rejects.toThrow(/LAST_ADMIN/);

      await pool.query(
        `INSERT INTO users (id, name, email, email_verified, role, locale) VALUES ('adm-unver', 'Unverified Admin', 'adm-unver@example.com', false, 'admin', 'en')`,
      );
      await pool.query(`UPDATE users SET role = 'customer' WHERE id = 'adm-unver'`);
      const uRow = await pool.query(`SELECT role FROM users WHERE id = 'adm-unver'`);
      expect(uRow.rows[0]).toEqual({ role: 'customer' });

      await pool.query(
        `INSERT INTO add_ons (kind, name_en, name_ja, name_vi) VALUES ('parking', 'Parking', '駐車券', 'Đỗ xe')`,
      );
      await pool.query(
        `INSERT INTO race_day_add_ons (race_day_id, add_on_id, price_minor, currency, capacity)
         SELECT rd.id, ao.id, 1000, 'JPY', 50 FROM race_days rd, add_ons ao ORDER BY rd.id LIMIT 1`,
      );
      await expect(
        pool.query(
          `INSERT INTO order_add_ons (order_id, race_day_add_on_id, quantity, unit_minor, currency)
           SELECT o.id, rdao.id, 1, 1000, 'USD' FROM orders o, race_day_add_ons rdao WHERE o.currency = 'JPY' LIMIT 1`,
        ),
      ).rejects.toThrow(/order_add_ons_\w+_currency_fk/);
    } finally {
      await pool.end();
    }
  }, 60_000);
});

describe('migration upgrade from 0012 to 0013', () => {
  it('upgrades from 0012, times old refunds from the outbox, leaves the rest editable and rejects new NULL succeeded refunds', async () => {
    const pool = new pg.Pool({ connectionString: dbUrlFor(await makeTempDb()), max: 5 });
    try {
      const db = drizzle(pool, { schema, casing: 'snake_case' });
      await migrate(db, { migrationsFolder: buildMigrationsUpTo(12) });
      await pool.query(`
        INSERT INTO venues (slug, name_en, country, region, timezone, lat, lng, surface, direction, disciplines, organiser, status, source_url)
        VALUES ('jp-v11', 'Tokyo', 'JP', 'Tokyo', 'Asia/Tokyo', 35.66, 139.48, ARRAY['turf']::venue_surface[], 'left', ARRAY['gallop']::discipline[], 'JRA', 'active', 'https://example.com/jp');
        INSERT INTO race_days (slug, venue_id, on_date, first_race_at, status, date_status)
        SELECT slug || '-2027-05-01', id, '2027-05-01', '2027-05-01T10:00:00Z', 'on_sale', 'confirmed' FROM venues LIMIT 1;
        INSERT INTO users (id, name, email, email_verified) VALUES ('u-v11', 'Old Buyer', 'old11@example.com', true);
      `);
      const [day] = (await pool.query<{ id: number }>('SELECT id FROM race_days LIMIT 1')).rows;
      const [ord] = (await pool.query<{ id: number }>(
        `INSERT INTO orders (code, user_id, race_day_id, status, currency, total_minor, locale, expires_at) VALUES ('RR23456789', 'u-v11', $1, 'paid', 'JPY', 3000, 'ja', '2027-01-01T00:00:00Z') RETURNING id`,
        [day!.id],
      )).rows;
      const [pay] = (await pool.query<{ id: number }>(
        `INSERT INTO payments (order_id, gateway, gateway_ref, amount_minor, currency, status, paid_at) VALUES ($1, 'simulator', 'p0012', 3000, 'JPY', 'succeeded', now()) RETURNING id`,
        [ord!.id],
      )).rows;
      await pool.query(
        `INSERT INTO refunds (payment_id, order_id, amount_minor, reason, key, status)
         VALUES ($1, $2, 1000, 'admin', 'k0012_timed', 'succeeded'), ($1, $2, 500, 'admin', 'k0012_queued', 'queued'),
                ($1, $2, 1500, 'admin', 'k0012_legacy', 'succeeded')`,
        [pay!.id, ord!.id],
      );
      await pool.query(`
        INSERT INTO outbox (kind, payload, dedupe_key, done_at)
        SELECT 'send_refund', jsonb_build_object('refundId', id, 'attempt', 1), 'send_refund:' || id, '2026-12-01T03:04:05Z'
        FROM refunds WHERE key = 'k0012_timed'
      `);

      await migrate(db, { migrationsFolder: FULL_MIGRATIONS });
      const [legacy] = (await pool.query<{ status: string; succeeded_at: Date | null; last_failed_at: Date | null }>(
        `SELECT status, succeeded_at, last_failed_at FROM refunds WHERE key = 'k0012_legacy'`,
      )).rows;
      expect(legacy).toEqual({ status: 'succeeded', succeeded_at: null, last_failed_at: null });
      const timed = await pool.query<{ succeeded_at: Date }>(`SELECT succeeded_at FROM refunds WHERE key = 'k0012_timed'`);
      expect(timed.rows[0]?.succeeded_at.toISOString()).toBe('2026-12-01T03:04:05.000Z');
      // A duplicate payout reported later adds a note to the old refund.
      expect((await pool.query(`UPDATE refunds SET note = 'alert' WHERE key = 'k0012_legacy'`)).rowCount).toBe(1);

      await expect(
        pool.query(
          `INSERT INTO refunds (payment_id, order_id, amount_minor, reason, key, status, succeeded_at) VALUES ($1, $2, 1000, 'admin', 'k0013_bad', 'succeeded', NULL)`,
          [pay!.id, ord!.id],
        ),
      ).rejects.toThrow(/refunds_succeeded_requires_succeeded_at/);
      // An older refund that had not been paid gets no exception either.
      await expect(
        pool.query(`UPDATE refunds SET status = 'succeeded' WHERE key = 'k0012_queued'`),
      ).rejects.toThrow(/refunds_succeeded_requires_succeeded_at/);
    } finally {
      await pool.end();
    }
  }, 60_000);
});
