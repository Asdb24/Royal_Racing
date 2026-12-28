import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { queryRows, type Db } from '@/db/client';
import { raceDays, users, venues } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import type { Viewer } from '@/modules/identity';
import { listAdminOrders } from './list';

let pgDb: PgTestDb;
let db: Db;
let admin: Viewer;
let sampleCode = '';
let sampleEmail = '';
let sampleName = '';
let sampleRaceDaySlug = '';

async function seedPerfFixture(targetDb: Db) {
  await targetDb.insert(users).values({
    id: 'perf-admin',
    name: 'Perf Admin',
    email: 'perf-admin@example.com',
    emailVerified: true,
    role: 'admin',
    locale: 'en',
  });
  const [venue] = await targetDb
    .insert(venues)
    .values({
      slug: 'perf-tokyo',
      nameEn: 'Tokyo Racecourse',
      nameJa: '東京競馬場',
      country: 'JP',
      region: 'Tokyo',
      timezone: 'Asia/Tokyo',
      lat: 35.66,
      lng: 139.48,
      surface: ['turf'],
      direction: 'left',
      disciplines: ['gallop'],
      organiser: 'JRA',
      status: 'active',
      sourceUrl: 'https://japanracing.jp/tokyo',
    })
    .returning();
  const [dayA, dayB] = await targetDb
    .insert(raceDays)
    .values([
      { slug: 'perf-day-a', venueId: venue!.id, onDate: '2027-05-30', firstRaceAt: new Date('2027-05-30T01:00:00Z'), status: 'on_sale', dateStatus: 'confirmed' },
      { slug: 'perf-day-b', venueId: venue!.id, onDate: '2027-06-06', firstRaceAt: new Date('2027-06-06T01:00:00Z'), status: 'on_sale', dateStatus: 'confirmed' },
    ])
    .returning();
  return { dayAId: dayA!.id, dayBId: dayB!.id, dayBSlug: dayB!.slug };
}

async function seedFiftyThousandOrders(targetDb: Db, dayAId: number, dayBId: number) {
  await targetDb.execute(sql`
    INSERT INTO users (id, name, email, email_verified, role, locale)
    SELECT 'perf-u-' || g, 'Buyer Number ' || g, 'buyer' || g || '@example.com', true, 'customer', 'en'
    FROM generate_series(1, 2000) AS g
  `);
  await targetDb.execute(sql`
    WITH raw AS (
      SELECT g,
        'RR' ||
          substr('23456789ABCDEFGHJKLMNPQRSTUVWXYZ', ((g / 1048576) % 32) + 1, 1) ||
          substr('23456789ABCDEFGHJKLMNPQRSTUVWXYZ', ((g / 32768) % 32) + 1, 1) ||
          substr('23456789ABCDEFGHJKLMNPQRSTUVWXYZ', ((g / 1024) % 32) + 1, 1) ||
          substr('23456789ABCDEFGHJKLMNPQRSTUVWXYZ', ((g / 32) % 32) + 1, 1) ||
          substr('23456789ABCDEFGHJKLMNPQRSTUVWXYZ', (g % 32) + 1, 1) || 'ABC' AS code,
        'perf-u-' || ((g % 2000) + 1) AS user_id,
        CASE WHEN g % 2 = 0 THEN ${dayAId}::int ELSE ${dayBId}::int END AS race_day_id,
        CASE WHEN g % 10 = 0 THEN 'refunded' WHEN g % 10 = 1 THEN 'cancelled' WHEN g % 10 = 2 THEN 'expired' WHEN g % 10 = 3 THEN 'partially_refunded' ELSE 'paid' END::order_status AS status
      FROM generate_series(1, 50000) AS g
    )
    INSERT INTO orders (code, user_id, race_day_id, status, currency, total_minor, add_ons_minor, tax_rate_bps, locale, expires_at, created_at)
    SELECT code, user_id, race_day_id, status, 'JPY'::currency, 10000, 0, 1000, 'en'::locale, now() + interval '10 minutes', now() - (g || ' seconds')::interval
    FROM raw
  `);
  await targetDb.execute(sql`ANALYZE orders, users, race_days`);
}

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
  admin = { id: 'perf-admin', name: 'Perf Admin', email: 'perf-admin@example.com', emailVerified: true, role: 'admin', locale: 'en' };
  const seeded = await seedPerfFixture(db);
  sampleRaceDaySlug = seeded.dayBSlug;
  await seedFiftyThousandOrders(db, seeded.dayAId, seeded.dayBId);
  const rows = await queryRows<{ code: string; email: string; name: string }>(
    db,
    sql`SELECT o.code, u.email, u.name FROM orders o JOIN users u ON u.id = o.user_id ORDER BY o.id DESC LIMIT 1`,
  );
  sampleCode = rows[0]!.code;
  sampleEmail = rows[0]!.email;
  sampleName = rows[0]!.name;
}, 120_000);

afterAll(async () => {
  await pgDb.drop();
});

async function timeQuery(label: string, fn: () => Promise<{ ok: boolean; value?: { total: number; items: unknown[] } }>) {
  const start = performance.now();
  const res = await fn();
  const ms = performance.now() - start;
  console.log(`[perf 50k orders] ${label}: ${ms.toFixed(1)}ms (total=${res.value?.total ?? 0}, pageLen=${res.value?.items.length ?? 0})`);
  expect(res.ok).toBe(true);
  expect(ms).toBeLessThan(300);
}

describe('listAdminOrders performance at 50,000 orders', () => {
  it('stays under 300ms for all filter and pagination shapes', async () => {
    await timeQuery('unfiltered page 1', () => listAdminOrders(db, admin, { page: 1 }));
    await timeQuery('unfiltered page 20', () => listAdminOrders(db, admin, { page: 20 }));
    await timeQuery('exact order code', () => listAdminOrders(db, admin, { q: sampleCode }));
    await timeQuery('buyer email', () => listAdminOrders(db, admin, { q: sampleEmail }));
    await timeQuery('buyer name', () => listAdminOrders(db, admin, { q: sampleName }));
    await timeQuery('status paid', () => listAdminOrders(db, admin, { status: 'paid', page: 1 }));
    await timeQuery('race day slug', () => listAdminOrders(db, admin, { raceDay: sampleRaceDaySlug, page: 1 }));
    await timeQuery('race day venue name', () => listAdminOrders(db, admin, { raceDay: 'Tokyo', page: 1 }));
    await timeQuery('race day venue and date', () => listAdminOrders(db, admin, { raceDay: 'Tokyo 2027-06-06', page: 1 }));
  });
});
