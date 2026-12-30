import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { getPgErrorCode } from '@/db/error';
import * as schema from '@/db/schema';
import { seatClaims } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { adminRefundOrder, updateStandPrices } from '@/modules/admin';
import { holdPackageSeats, holdSeats } from '@/modules/booking';
import { settlePayment } from '@/modules/payments';
import { getAdminPackageDetail, updatePackage } from './index';
import {
  createOnSalePackage,
  dbNow,
  insertOpenPayment,
  seedPackageWorld,
  truncatePackageWorld,
  type PackageTestWorld,
} from './package-test-fixtures';

let pgDb: PgTestDb;
let db: Db;
let fx: PackageTestWorld;

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

beforeEach(async () => {
  await truncatePackageWorld(db);
  fx = await seedPackageWorld(db);
});

afterAll(async () => {
  await pgDb.drop();
});

function isDeadlockError(err: unknown): boolean {
  let cur: unknown = err;
  while (cur && typeof cur === 'object') {
    if ((cur as { code?: string }).code === '40P01') return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

async function expectPgError(promise: Promise<unknown>, expectedCode: string): Promise<void> {
  try {
    await promise;
    throw new Error(`Expected PG error ${expectedCode}`);
  } catch (err) {
    expect(getPgErrorCode(err)).toBe(expectedCode);
  }
}

async function runOnThreeConnections<A, B, C>(fnA: (cdb: Db) => Promise<A>, fnB: (cdb: Db) => Promise<B>, fnC: (cdb: Db) => Promise<C>): Promise<[A, B, C]> {
  const [c1, c2, c3] = await Promise.all([pgDb.pool.connect(), pgDb.pool.connect(), pgDb.pool.connect()]);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  try {
    const p1 = gate.then(() => fnA(drizzle(c1, { schema, casing: 'snake_case' }) as unknown as Db));
    const p2 = gate.then(() => fnB(drizzle(c2, { schema, casing: 'snake_case' }) as unknown as Db));
    const p3 = gate.then(() => fnC(drizzle(c3, { schema, casing: 'snake_case' }) as unknown as Db));
    release();
    return await Promise.all([p1, p2, p3]);
  } finally {
    c1.release();
    c2.release();
    c3.release();
  }
}

async function testPackageAndAlertConstraints() {
  const pkgId = await createOnSalePackage(db, fx.admin, fx, { slug: 'constraints-pkg' });
  await expectPgError(db.execute(sql`INSERT INTO packages (slug, venue_id, name_en, name_ja, name_vi, discount_bps) VALUES ('constraints-pkg', ${fx.venueId}, 'Dup', 'Dup', 'Dup', 100)`), '23505');
  await expectPgError(db.execute(sql`INSERT INTO packages (slug, venue_id, name_en, name_ja, name_vi, discount_bps) VALUES ('bad-bps', ${fx.venueId}, 'Bad', 'Bad', 'Bad', 6000)`), '23514');
  await expectPgError(db.execute(sql`INSERT INTO packages (slug, venue_id, name_en, name_ja, name_vi, discount_bps) VALUES ('bad-venue', 999999, 'Bad', 'Bad', 'Bad', 100)`), '23503');
  await expectPgError(db.execute(sql`INSERT INTO race_alerts (user_id, race_day_id, race_series_id, notify_on_sale) VALUES (${fx.users[0]!}, ${fx.dayIds[0]}, ${fx.seriesId}, true)`), '23514');
  const lotRes = await db.execute(sql`
    INSERT INTO lotteries (race_day_id, registration_opens_at, registration_closes_at, claim_window_hours, seed_commitment, seed_secret_ciphertext)
    VALUES (${fx.dayIds[2]}, clock_timestamp(), clock_timestamp() + interval '1 hour', 24, repeat('a', 64), 'v1:' || repeat('a', 24) || ':' || repeat('b', 32) || ':' || repeat('c', 128)) RETURNING id
  `);
  const lotId = Number((lotRes as { rows: Array<{ id: number }> }).rows[0]!.id);
  const entryRes = await db.execute(sql`
    INSERT INTO lottery_entries (lottery_id, race_day_id, stand_id, venue_id, user_id, quantity, status)
    VALUES (${lotId}, ${fx.dayIds[2]}, ${fx.finishStandId}, ${fx.venueId}, ${fx.users[0]!}, 1, 'submitted') RETURNING id
  `);
  const entryId = Number((entryRes as { rows: Array<{ id: number }> }).rows[0]!.id);
  await expectPgError(db.execute(sql`INSERT INTO orders (code, race_day_id, user_id, package_id, lottery_entry_id, status, currency, total_minor, expires_at, locale) VALUES ('RR23456789', ${fx.dayIds[0]}, ${fx.users[0]!}, ${pkgId}, ${entryId}, 'pending', 'JPY', 1000, clock_timestamp() + interval '10 min', 'en')`), '23514');
  const hold = await holdPackageSeats(db, { userId: fx.users[0]!, packageId: pkgId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
  if (!hold.ok) throw new Error('hold failed');
  const oiRes = await db.execute(sql`SELECT id, race_day_id, seat_id FROM order_items WHERE order_id = ${hold.value.orderId} LIMIT 1`);
  const oi = (oiRes as { rows: Array<{ id: number; race_day_id: number; seat_id: number }> }).rows[0]!;
  const wrongDayId = fx.dayIds.find((d) => d !== Number(oi.race_day_id))!;
  await expectPgError(db.execute(sql`INSERT INTO tickets (code, order_id, order_item_id, race_day_id, seat_id, status) VALUES ('T23456789ABC', ${hold.value.orderId}, ${oi.id}, ${wrongDayId}, ${oi.seat_id}, 'valid')`), '23503');
}

async function testConcurrentTicketsPerDay() {
  await db.execute(sql`UPDATE settings SET value = '2'::jsonb WHERE key = 'tickets_per_day'`);
  const pkgId = await createOnSalePackage(db, fx.admin, fx, { slug: 'limit-pkg' });
  const c1 = await pgDb.pool.connect();
  const c2 = await pgDb.pool.connect();
  try {
    const [r1, r2] = await Promise.all([
      holdPackageSeats(drizzle(c1, { schema, casing: 'snake_case' }) as unknown as Db, { userId: fx.users[0]!, packageId: pkgId, seatIds: [fx.finishSeats[0]!, fx.finishSeats[1]!], locale: 'en' }),
      holdSeats(drizzle(c2, { schema, casing: 'snake_case' }) as unknown as Db, { userId: fx.users[0]!, raceDayId: fx.dayIds[0], seatIds: [fx.finishSeats[2]!], locale: 'en' }),
    ]);
    expect(r1.ok || r2.ok).toBe(true);
    const claims = await db.select().from(seatClaims);
    expect(claims.filter((c) => c.raceDayId === fx.dayIds[0]).length).toBeLessThanOrEqual(2);
  } finally {
    c1.release();
    c2.release();
  }
}

async function testPricesRefundUpdateNoDeadlock() {
  const pkgId = await createOnSalePackage(db, fx.admin, fx, { slug: 'triple-race-pkg' });
  const hold = await holdPackageSeats(db, { userId: fx.users[0]!, packageId: pkgId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
  if (!hold.ok) throw new Error('hold failed');
  await insertOpenPayment(db, hold.value.orderId, 'sim-triple', hold.value.totalMinor);
  await settlePayment(db, { gateway: 'simulator', eventId: 'ev-triple', gatewayRef: 'sim-triple', type: 'succeeded', amountMinor: hold.value.totalMinor, currency: 'JPY', chargeRef: 'ch-triple', paidAt: await dbNow(db) });
  const detail = await getAdminPackageDetail(db, fx.admin, 'triple-race-pkg');
  if (!detail.ok || !detail.value) throw new Error('detail failed');
  const results = await runOnThreeConnections(
    (cdb) => updateStandPrices(cdb, fx.admin, { raceDayId: fx.dayIds[0], expectedVersion: 1, prices: [{ standId: fx.finishStandId, priceMinor: 11_000 }] }),
    (cdb) => adminRefundOrder(cdb, fx.admin, { orderId: hold.value.orderId, note: 'Goodwill refund', expectedAmountMinor: hold.value.totalMinor }),
    (cdb) => updatePackage(cdb, fx.admin, { packageId: pkgId, expectedVersion: detail.value!.version, nameEn: 'Updated Triple Race Pass' }),
  ).catch((err: unknown) => {
    expect(isDeadlockError(err)).toBe(false);
    throw err;
  });
  expect(results).toHaveLength(3);
}

describe('package and alert DB constraints and lock-order races (Postgres)', () => {
  it('enforces FK (23503), CHECK (23514), UNIQUE (23505), tickets composite FK, and bundle/lottery exclusivity', testPackageAndAlertConstraints);
  it('enforces concurrent tickets_per_day across single and bundle holds', testConcurrentTicketsPerDay);
  it('runs updateStandPrices, adminRefundOrder, and updatePackage concurrently with zero deadlocks', testPricesRefundUpdateNoDeadlock);
});
