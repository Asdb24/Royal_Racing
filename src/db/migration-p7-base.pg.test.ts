import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { getPgErrorCode } from './error';
import { queryRows, type Db } from './client';
import * as schema from './schema';
import { orderItems, orders, outbox, payments, seatClaims, users } from './schema';
import { assertSafeTestDbName, createPgTestDb } from './testing-pg';
import { holdSeats } from '@/modules/booking';
import { resetBookingState, seedBookingFixture } from '@/modules/booking/hold-test-fixtures';

const FULL_MIGRATIONS = path.resolve(import.meta.dirname, '../../drizzle');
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `rr-pg-p7-${maxIdx}-`));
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
    fs.copyFileSync(path.join(FULL_MIGRATIONS, `${entry.tag}.sql`), path.join(dir, `${entry.tag}.sql`));
    fs.copyFileSync(
      path.join(FULL_MIGRATIONS, `meta/${String(entry.idx).padStart(4, '0')}_snapshot.json`),
      path.join(dir, `meta/${String(entry.idx).padStart(4, '0')}_snapshot.json`),
    );
  }
  return dir;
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

async function seed0014PgWorld(pool: pg.Pool): Promise<number> {
  await pool.query(`
    INSERT INTO venues (slug, name_en, country, region, timezone, lat, lng, surface, direction, disciplines, organiser, status, source_url)
    VALUES ('tokyo-pg7', 'Tokyo', 'JP', 'Tokyo', 'Asia/Tokyo', 35.66, 139.48, ARRAY['turf']::venue_surface[], 'left', ARRAY['gallop']::discipline[], 'JRA', 'active', 'https://example.com/jp');
    INSERT INTO stands (venue_id, code, kind, capacity, covered, track_view) SELECT id, 'finish', 'reserved', 10, true, 'finish' FROM venues LIMIT 1;
    INSERT INTO seats (stand_id, block, row, number, type) SELECT id, 1, 'A', n, 'standard' FROM stands, generate_series(1, 3) AS n;
    INSERT INTO race_days (slug, venue_id, on_date, first_race_at, status, date_status)
    SELECT 'tokyo-pg7-2027-05-01', id, '2027-05-01', '2027-05-01T10:00:00Z', 'on_sale', 'confirmed' FROM venues LIMIT 1;
    INSERT INTO users (id, name, email, email_verified, is_demo, demo_kind, demo_expires_at) VALUES
      ('u-pg-real', 'Real', 'real@example.com', true, false, NULL, NULL),
      ('u-pg-demo', 'Demo', 'demo@demo.invalid', true, true, 'customer', now() + interval '1 day');
  `);
  const dayId = Number((await pool.query<{ id: number }>('SELECT id FROM race_days LIMIT 1')).rows[0]!.id);
  const seatRows = (await pool.query<{ id: number; stand_id: number }>('SELECT id, stand_id FROM seats ORDER BY id')).rows;
  const ordRows = (await pool.query<{ id: number }>(
    `INSERT INTO orders (code, user_id, race_day_id, status, currency, total_minor, locale, expires_at, is_demo) VALUES
      ('RR23456789', 'u-pg-real', $1, 'pending', 'JPY', 3000, 'en', now() + interval '10 minutes', false),
      ('RRABCDEFGH', 'u-pg-demo', $1, 'pending', 'JPY', 3000, 'en', now() + interval '10 minutes', true)
     RETURNING id`,
    [dayId],
  )).rows;
  await pool.query(
    `INSERT INTO order_items (order_id, seat_id, stand_id, price_minor, currency) VALUES ($1, $2, $3, 3000, 'JPY'), ($4, $5, $6, 3000, 'JPY')`,
    [ordRows[0]!.id, seatRows[0]!.id, seatRows[0]!.stand_id, ordRows[1]!.id, seatRows[1]!.id, seatRows[1]!.stand_id],
  );
  await pool.query(
    `INSERT INTO seat_claims (race_day_id, seat_id, user_id, order_id, state, expires_at) VALUES
      ($1, $2, 'u-pg-real', $3, 'held', now() + interval '10 minutes'),
      ($1, $4, 'u-pg-demo', $5, 'held', now() + interval '10 minutes')`,
    [dayId, seatRows[0]!.id, ordRows[0]!.id, seatRows[1]!.id, ordRows[1]!.id],
  );
  await pool.query(
    `INSERT INTO payments (order_id, gateway, gateway_ref, amount_minor, currency, status) VALUES
      ($1, 'simulator', 'sim_pg_1', 3000, 'JPY', 'open'), ($2, 'simulator', 'sim_pg_2', 3000, 'JPY', 'open')`,
    [ordRows[0]!.id, ordRows[1]!.id],
  );
  return dayId;
}

describe('Phase 7.0 PostgreSQL upgrade and concurrency', () => {
  it('upgrades a populated 0014 database to 0016 with rows intact and demo/real delete trigger', async () => {
    const pool = new pg.Pool({ connectionString: dbUrlFor(await makeTempDb()), max: 5 });
    try {
      const db = drizzle(pool, { schema, casing: 'snake_case' });
      await migrate(db, { migrationsFolder: buildMigrationsUpTo(14) });
      const dayId = await seed0014PgWorld(pool);
      await migrate(db, { migrationsFolder: FULL_MIGRATIONS });
      const items = await db.select().from(orderItems);
      expect(items.every((i) => i.raceDayId === dayId)).toBe(true);

      await db.delete(users).where(eq(users.id, 'u-pg-demo'));
      await db.delete(users).where(eq(users.id, 'u-pg-real'));
      expect(await db.select().from(seatClaims)).toHaveLength(0);
      expect((await db.select().from(payments)).every((p) => p.status === 'expired')).toBe(true);
      expect((await db.select().from(orders)).every((o) => o.status === 'cancelled' && o.userId === null)).toBe(true);
      expect((await db.select().from(outbox)).map((r) => r.kind)).toEqual(['expire_payment', 'expire_payment']);
    } finally {
      await pool.end();
    }
  }, 60_000);
});

describe('Phase 7.0 PostgreSQL concurrency and outbox guards', () => {
  it('races concurrent holdSeats and DELETE FROM users without 40P01 deadlocks or orphaned claims', async () => {
    const pgDb = await createPgTestDb();
    try {
      await resetBookingState(pgDb.db);
      const fx = await seedBookingFixture(pgDb.db, 20);
      for (let i = 0; i < 10; i++) {
        const uid = fx.userIds[i]!;
        const s1 = fx.finishSeats[i * 2]!;
        const s2 = fx.finishSeats[i * 2 + 1]!;
        await holdSeats(pgDb.db, { userId: uid, raceDayId: fx.raceDayId, seatIds: [s1], locale: 'en' });
        const dbA = drizzle(pgDb.pool, { schema, casing: 'snake_case' }) as unknown as Db;
        const dbB = drizzle(pgDb.pool, { schema, casing: 'snake_case' }) as unknown as Db;
        const [holdRes, delRes] = await Promise.allSettled([
          holdSeats(dbA, { userId: uid, raceDayId: fx.raceDayId, seatIds: [s2], locale: 'en' }),
          dbB.delete(users).where(eq(users.id, uid)),
        ]);
        for (const r of [holdRes, delRes]) {
          if (r.status === 'rejected') {
            expect(getPgErrorCode(r.reason)).not.toBe('40P01');
          }
        }
      }
      const orphaned = await queryRows<{ seat_id: number }>(
        pgDb.db,
        sql`SELECT sc.seat_id FROM seat_claims sc JOIN orders o ON o.id = sc.order_id WHERE o.status IN ('cancelled', 'expired')`,
      );
      expect(orphaned).toHaveLength(0);
    } finally {
      await pgDb.drop();
    }
  }, 60_000);
});
