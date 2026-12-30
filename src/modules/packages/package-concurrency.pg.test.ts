import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import * as schema from '@/db/schema';
import { orders, seatClaims, tickets } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { holdPackageSeats, holdSeats } from '@/modules/booking';
import { expirePendingOrders } from '@/modules/outbox';
import { settlePayment } from '@/modules/payments';
import { createOnSalePackage, dbNow, insertOpenPayment, seedPackageWorld, truncatePackageWorld, type PackageTestWorld } from './package-test-fixtures';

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

async function runOnTwoConnections<A, B>(fnA: (cdb: Db) => Promise<A>, fnB: (cdb: Db) => Promise<B>): Promise<[A, B]> {
  const c1 = await pgDb.pool.connect();
  const c2 = await pgDb.pool.connect();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  try {
    const p1 = gate.then(() => fnA(drizzle(c1, { schema, casing: 'snake_case' }) as unknown as Db));
    const p2 = gate.then(() => fnB(drizzle(c2, { schema, casing: 'snake_case' }) as unknown as Db));
    release();
    return await Promise.all([p1, p2]);
  } finally {
    c1.release();
    c2.release();
  }
}

async function testOppositeDayOrderBundles() {
  const pkgA = await createOnSalePackage(db, fx.admin, fx, { slug: 'pkg-a', raceDayIds: [fx.dayIds[0], fx.dayIds[1]] });
  const pkgB = await createOnSalePackage(db, fx.admin, fx, { slug: 'pkg-b', raceDayIds: [fx.dayIds[1], fx.dayIds[0]] });
  const [r1, r2] = await runOnTwoConnections(
    (cdb) => holdPackageSeats(cdb, { userId: fx.users[0]!, packageId: pkgA, seatIds: [fx.finishSeats[0]!], locale: 'en' }),
    (cdb) => holdPackageSeats(cdb, { userId: fx.users[1]!, packageId: pkgB, seatIds: [fx.finishSeats[0]!], locale: 'en' }),
  ).catch((err: unknown) => { expect(isDeadlockError(err)).toBe(false); throw err; });
  expect([r1.ok, r2.ok].filter(Boolean)).toHaveLength(1);
  expect(r1.ok ? r2 : r1).toMatchObject({ ok: false, error: { code: 'SEATS_TAKEN' } });
  const winnerOrderId = r1.ok ? r1.value.orderId : (r2.ok ? r2.value.orderId : 0);
  const claims = await db.select().from(seatClaims);
  expect(claims).toHaveLength(2);
  expect(claims.every((c) => c.orderId === winnerOrderId)).toBe(true);
}

async function testBundleVsSingleHold() {
  const pkgId = await createOnSalePackage(db, fx.admin, fx, { slug: 'pkg-vs-single' });
  const [bundleRes, singleRes] = await runOnTwoConnections(
    (cdb) => holdPackageSeats(cdb, { userId: fx.users[0]!, packageId: pkgId, seatIds: [fx.finishSeats[1]!], locale: 'en' }),
    (cdb) => holdSeats(cdb, { userId: fx.users[1]!, raceDayId: fx.dayIds[1], seatIds: [fx.finishSeats[1]!], locale: 'en' }),
  );
  expect([bundleRes.ok, singleRes.ok].filter(Boolean)).toHaveLength(1);
  const claims = await db.select().from(seatClaims);
  if (bundleRes.ok) {
    expect(claims).toHaveLength(2);
    expect(claims.every((c) => c.orderId === bundleRes.value.orderId)).toBe(true);
  } else if (singleRes.ok) {
    expect(claims).toHaveLength(1);
    expect(claims[0]!.orderId).toBe(singleRes.value.orderId);
  }
}

async function testSettleVsExpire() {
  const pkgId = await createOnSalePackage(db, fx.admin, fx, { slug: 'pkg-settle-exp' });
  const hold = await holdPackageSeats(db, { userId: fx.users[0]!, packageId: pkgId, seatIds: [fx.finishSeats[2]!], locale: 'en' });
  if (!hold.ok) throw new Error('hold failed');
  await insertOpenPayment(db, hold.value.orderId, 'sim-race-exp', hold.value.totalMinor);
  const past = new Date((await dbNow(db)).getTime() - 60_000);
  await db.execute(sql`UPDATE orders SET expires_at = ${past.toISOString()}::timestamptz WHERE id = ${hold.value.orderId}`);
  const [settleOut] = await runOnTwoConnections(
    (cdb) => settlePayment(cdb, { gateway: 'simulator', eventId: 'ev-race-exp', gatewayRef: 'sim-race-exp', type: 'succeeded', amountMinor: hold.value.totalMinor, currency: 'JPY', chargeRef: 'ch-race-exp', paidAt: new Date() }),
    (cdb) => expirePendingOrders(cdb),
  );
  const [ord] = await db.select().from(orders).where(eq(orders.id, hold.value.orderId));
  const claims = await db.select().from(seatClaims).where(eq(seatClaims.orderId, hold.value.orderId));
  const issued = await db.select().from(tickets).where(eq(tickets.orderId, hold.value.orderId));
  expect(['PAID', 'PAID_LATE', 'REFUNDED']).toContain(settleOut);
  if (settleOut === 'PAID' || settleOut === 'PAID_LATE') {
    expect(ord?.status).toBe('paid');
    expect(claims).toHaveLength(2);
    expect(issued).toHaveLength(2);
  } else {
    expect(claims).toHaveLength(0);
    expect(issued).toHaveLength(0);
  }
}

describe('package booking concurrency (two Postgres connections)', () => {
  it('avoids deadlocks when two bundles share days in opposite order', testOppositeDayOrderBundles);
  it('guarantees atomic winner between bundle hold and single-day hold on one shared day', testBundleVsSingleHold);
  it('serializes bundle settlePayment against expirePendingOrders with no seat leak', testSettleVsExpire);
});
