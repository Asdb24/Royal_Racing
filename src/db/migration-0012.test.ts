import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, describe, expect, it } from 'vitest';
import type { Db } from './client';
import { getRootErrorMessage } from './error';
import * as schema from './schema';

const FULL_MIGRATIONS = path.resolve(import.meta.dirname, '../../drizzle');
const tempDirs: string[] = [];

function buildMigrationsUpTo(maxIdx: number): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `rr-pglite-mig-${maxIdx}-`));
  tempDirs.push(dir);
  fs.mkdirSync(path.join(dir, 'meta'), { recursive: true });
  const journal = JSON.parse(
    fs.readFileSync(path.join(FULL_MIGRATIONS, 'meta/_journal.json'), 'utf8'),
  ) as { version: string; dialect: string; entries: Array<{ idx: number; tag: string }> };
  const kept = journal.entries.filter((e) => e.idx <= maxIdx);
  fs.writeFileSync(
    path.join(dir, 'meta/_journal.json'),
    JSON.stringify({ ...journal, entries: kept }, null, 2),
  );
  for (const entry of kept) {
    fs.copyFileSync(
      path.join(FULL_MIGRATIONS, `${entry.tag}.sql`),
      path.join(dir, `${entry.tag}.sql`),
    );
    fs.copyFileSync(
      path.join(FULL_MIGRATIONS, `meta/${String(entry.idx).padStart(4, '0')}_snapshot.json`),
      path.join(dir, `meta/${String(entry.idx).padStart(4, '0')}_snapshot.json`),
    );
  }
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

async function seed0011Data(db: Db) {
  await db.execute(sql`
    INSERT INTO users (id, name, email, email_verified, role, locale)
    VALUES
      ('adm-ver', 'Verified Admin', 'adm-ver@example.com', true, 'admin', 'en'),
      ('adm-unver', 'Unverified Admin', 'adm-unver@example.com', false, 'admin', 'en'),
      ('cust-1', 'Customer One', 'cust1@example.com', true, 'customer', 'en')
  `);
  await db.execute(sql`
    INSERT INTO venues (slug, name_en, country, region, timezone, lat, lng, surface, direction, disciplines, organiser, status, source_url)
    VALUES ('obihiro', 'Obihiro', 'JP', 'Hokkaido', 'Asia/Tokyo', 42.92, 143.19, ARRAY['dirt']::venue_surface[], 'straight', ARRAY['banei']::discipline[], 'NAR', 'active', 'https://example.com/obihiro')
  `);
  await db.execute(sql`
    INSERT INTO race_series (slug, name_en)
    VALUES ('obihiro-kinen', 'Obihiro Kinen')
  `);
  await db.execute(sql`
    INSERT INTO race_days (slug, venue_id, on_date, first_race_at, status, date_status)
    SELECT 'obihiro-2027-01-02', id, '2027-01-02', '2027-01-02T01:00:00Z', 'on_sale', 'confirmed' FROM venues WHERE slug = 'obihiro'
  `);
  await db.execute(sql`
    INSERT INTO races (race_day_id, series_id, season, discipline, source_group, distance_m, surface, source_url)
    SELECT rd.id, rs.id, 2027, 'gallop', 'banei', 200, 'dirt', 'https://example.com/obihiro-race'
    FROM race_days rd JOIN race_series rs ON rs.slug = 'obihiro-kinen'
    WHERE rd.slug = 'obihiro-2027-01-02'
  `);
  await db.execute(sql`
    INSERT INTO orders (code, user_id, race_day_id, status, currency, total_minor, locale, expires_at)
    SELECT 'RR23456789', 'cust-1', id, 'pending', 'JPY', 3000, 'ja', now() + interval '10 minutes'
    FROM race_days WHERE slug = 'obihiro-2027-01-02'
  `);
  await db.execute(sql`
    INSERT INTO add_ons (kind, name_en, name_ja, name_vi) VALUES ('parking', 'Parking', '駐車券', 'Đỗ xe')
  `);
  await db.execute(sql`
    INSERT INTO race_day_add_ons (race_day_id, add_on_id, price_minor, currency, capacity)
    SELECT rd.id, ao.id, 1000, 'JPY', 50 FROM race_days rd, add_ons ao WHERE rd.slug = 'obihiro-2027-01-02'
  `);
  await db.execute(sql`
    INSERT INTO order_add_ons (order_id, race_day_add_on_id, quantity, unit_minor, currency)
    SELECT o.id, rdao.id, 1, 1000, 'JPY' FROM orders o, race_day_add_ons rdao
  `);
  await db.execute(sql`
    INSERT INTO outbox (kind, payload, dedupe_key, attempts, next_attempt_at)
    VALUES
      ('send_refund', '{"refundId": 42, "attempt": 1}'::jsonb, 'send_refund:42:1', 0, now() - interval '1 minute'),
      ('send_refund', '{"refundId": 99, "attempt": 1}'::jsonb, 'send_refund:99:1', 8, now() - interval '5 minutes')
  `);
}

async function explainPlan(db: Db, query: ReturnType<typeof sql>): Promise<string> {
  const res = (await db.execute(query)) as { rows: Array<{ 'QUERY PLAN'?: string }> };
  return res.rows.map((r) => r['QUERY PLAN'] ?? '').join('\n');
}

async function assertD1AndD9(db: Db) {
  const racesRes = (await db.execute(sql`SELECT discipline FROM races`)) as {
    rows: Array<{ discipline: string }>;
  };
  expect(racesRes.rows[0]?.discipline).toBe('banei');

  await expect(
    db.execute(sql`
      INSERT INTO order_add_ons (order_id, race_day_add_on_id, quantity, unit_minor, currency)
      SELECT o.id, rdao.id, 1, 1000, 'USD' FROM orders o, race_day_add_ons rdao
    `),
  ).rejects.toThrow();

  await expect(
    db.execute(sql`
      INSERT INTO venues (slug, name_en, country, region, timezone, lat, lng, surface, direction, disciplines, organiser, status, source_url)
      VALUES ('bad-2d', 'Bad 2D', 'JP', 'Tokyo', 'Asia/Tokyo', 35.0, 139.0, ARRAY['turf']::venue_surface[], 'left', ARRAY[ARRAY['gallop']]::discipline[], 'JRA', 'active', 'https://example.com/bad')
    `),
  ).rejects.toThrow();

  let d1Err: unknown;
  try {
    await db.execute(sql`UPDATE users SET email_verified = false WHERE id = 'adm-ver'`);
  } catch (e) {
    d1Err = e;
  }
  expect(getRootErrorMessage(d1Err)).toMatch(/LAST_ADMIN/);
}

async function assertIndexesEligible(db: Db) {
  await db.execute(sql`SET enable_seqscan = off`);
  expect(
    await explainPlan(db, sql`EXPLAIN SELECT id FROM outbox WHERE done_at IS NULL AND attempts < 8 AND next_attempt_at <= now() ORDER BY next_attempt_at ASC, id ASC LIMIT 20`),
  ).toContain('outbox_pending_next_attempt_idx');
  expect(
    await explainPlan(db, sql`EXPLAIN SELECT id FROM outbox WHERE done_at IS NULL AND attempts >= 8 ORDER BY created_at DESC, id DESC LIMIT 20`),
  ).toContain('outbox_dead_created_idx');
  expect(
    await explainPlan(db, sql`EXPLAIN SELECT id FROM outbox WHERE kind = 'send_refund' AND done_at IS NULL AND payload->>'refundId' = '42'`),
  ).toContain('outbox_pending_refund_id_idx');
  expect(
    await explainPlan(db, sql`EXPLAIN SELECT id FROM orders WHERE status = 'pending' AND expires_at <= now() ORDER BY expires_at, id LIMIT 50`),
  ).toContain('orders_pending_expires_idx');
  expect(
    await explainPlan(db, sql`EXPLAIN SELECT id FROM orders WHERE race_day_id = 1 AND status IN ('paid', 'partially_refunded')`),
  ).toContain('orders_race_day_status_idx');
  expect(
    await explainPlan(db, sql`EXPLAIN SELECT id FROM users WHERE role = 'admin' AND email_verified = true`),
  ).toContain('users_verified_admins_idx');
  expect(
    await explainPlan(db, sql`EXPLAIN SELECT id FROM invoices WHERE original_id = 1 AND kind = 'adjustment'`),
  ).toContain('invoices_original_id_idx');
}

describe('migration 0012 upgrade from populated 0011', () => {
  it('applies cleanly, enforces D-1/D-9 invariants, and makes D-6/D-8 indexes eligible', async () => {
    const client = new PGlite();
    const pgliteDb = drizzle(client, { schema, casing: 'snake_case' });
    const db = pgliteDb as unknown as Db;

    await migrate(pgliteDb, { migrationsFolder: buildMigrationsUpTo(11) });
    await seed0011Data(db);
    await migrate(pgliteDb, { migrationsFolder: buildMigrationsUpTo(12) });

    await assertD1AndD9(db);
    await assertIndexesEligible(db);
  });

  it('D-5: allows deleting or demoting unverified admins when 0 verified admins exist', async () => {
    const client = new PGlite();
    const pgliteDb = drizzle(client, { schema, casing: 'snake_case' });
    await migrate(pgliteDb, { migrationsFolder: buildMigrationsUpTo(12) });
    const db = pgliteDb as unknown as Db;
    await db.execute(sql`
      INSERT INTO users (id, name, email, email_verified, role, locale)
      VALUES
        ('sole-unver', 'Sole Unverified', 'sole-unver@example.com', false, 'admin', 'en'),
        ('sole-unver-2', 'Sole Unverified 2', 'sole-unver-2@example.com', false, 'admin', 'en')
    `);
    await db.execute(sql`UPDATE users SET role = 'customer' WHERE id = 'sole-unver-2'`);
    await db.execute(sql`DELETE FROM users WHERE id = 'sole-unver'`);
    const left = (await db.execute(sql`SELECT id, role FROM users`)) as {
      rows: Array<{ id: string; role: string }>;
    };
    expect(left.rows).toEqual([{ id: 'sole-unver-2', role: 'customer' }]);
  });
});
