import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import * as schema from '@/db/schema';
import { orders, refunds, seatClaims, tickets, users } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { holdPackageSeats } from '@/modules/booking';
import { cancelRaceDay, settlePayment } from '@/modules/payments';
import { cancelPackageOrder, quotePackageOrderCancel } from '@/modules/tickets';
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

async function testCancelDayVsSettle() {
  const pkgId = await createOnSalePackage(db, fx.admin, fx, { slug: 'pkg-day-cancel-race' });
  const hold = await holdPackageSeats(db, { userId: fx.users[0]!, packageId: pkgId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
  if (!hold.ok) throw new Error('hold failed');
  await insertOpenPayment(db, hold.value.orderId, 'sim-cancel-race', hold.value.totalMinor);
  const now = await dbNow(db);
  const [settleOut] = await runOnTwoConnections(
    (cdb) => settlePayment(cdb, { gateway: 'simulator', eventId: 'ev-cancel-race', gatewayRef: 'sim-cancel-race', type: 'succeeded', amountMinor: hold.value.totalMinor, currency: 'JPY', chargeRef: 'ch-cancel-race', paidAt: now }),
    (cdb) => cancelRaceDay(cdb, fx.admin, { raceDayId: fx.dayIds[0], note: 'Weather' }),
  ).catch((err: unknown) => { expect(isDeadlockError(err)).toBe(false); throw err; });
  const refRows = await db.select().from(refunds).where(eq(refunds.orderId, hold.value.orderId));
  const totalRefunded = refRows.reduce((s, r) => s + r.amountMinor, 0);
  expect(totalRefunded).toBeLessThanOrEqual(hold.value.totalMinor);
  if (settleOut === 'PAID') {
    const [ord] = await db.select().from(orders).where(eq(orders.id, hold.value.orderId));
    expect(['partially_refunded', 'paid']).toContain(ord?.status);
  } else {
    expect(settleOut).toBe('REFUNDED');
    expect(totalRefunded).toBe(hold.value.totalMinor);
  }
}

async function testDoubleSubmitPackageCancel() {
  const pkgId = await createOnSalePackage(db, fx.admin, fx, { slug: 'pkg-double-cancel' });
  const hold = await holdPackageSeats(db, { userId: fx.users[0]!, packageId: pkgId, seatIds: [fx.finishSeats[1]!], locale: 'en' });
  if (!hold.ok) throw new Error('hold failed');
  await insertOpenPayment(db, hold.value.orderId, 'sim-dbl-cancel', hold.value.totalMinor);
  await settlePayment(db, { gateway: 'simulator', eventId: 'ev-dbl-cancel', gatewayRef: 'sim-dbl-cancel', type: 'succeeded', amountMinor: hold.value.totalMinor, currency: 'JPY', chargeRef: 'ch-dbl-cancel', paidAt: await dbNow(db) });
  const q = await quotePackageOrderCancel(db, { userId: fx.users[0]!, orderCode: hold.value.code });
  if (!q.ok) throw new Error('quote failed');
  const [r1, r2] = await runOnTwoConnections(
    (cdb) => cancelPackageOrder(cdb, { userId: fx.users[0]!, orderCode: hold.value.code, expectedAmountMinor: q.value.refundMinor }),
    (cdb) => cancelPackageOrder(cdb, { userId: fx.users[0]!, orderCode: hold.value.code, expectedAmountMinor: q.value.refundMinor }),
  );
  expect([r1.ok, r2.ok].filter(Boolean)).toHaveLength(1);
  expect(r1.ok ? r2 : r1).toEqual({ ok: false, error: 'ALREADY_CANCELLED' });
  const refRows = await db.select().from(refunds).where(eq(refunds.orderId, hold.value.orderId));
  expect(refRows).toHaveLength(1);
  expect(refRows[0]!.amountMinor).toBe(hold.value.totalMinor);
}

async function testDeleteUserDuringSettle() {
  const pkgId = await createOnSalePackage(db, fx.admin, fx, { slug: 'pkg-del-user' });
  const hold = await holdPackageSeats(db, { userId: fx.users[2]!, packageId: pkgId, seatIds: [fx.finishSeats[2]!], locale: 'en' });
  if (!hold.ok) throw new Error('hold failed');
  await insertOpenPayment(db, hold.value.orderId, 'sim-del-user', hold.value.totalMinor);
  const now = await dbNow(db);
  const [settleOut] = await runOnTwoConnections(
    (cdb) => settlePayment(cdb, { gateway: 'simulator', eventId: 'ev-del-user', gatewayRef: 'sim-del-user', type: 'succeeded', amountMinor: hold.value.totalMinor, currency: 'JPY', chargeRef: 'ch-del-user', paidAt: now }),
    (cdb) => cdb.delete(users).where(eq(users.id, fx.users[2]!)),
  ).catch((err: unknown) => { expect(isDeadlockError(err)).toBe(false); throw err; });
  const issued = await db.select().from(tickets).where(eq(tickets.orderId, hold.value.orderId));
  const claims = await db.select().from(seatClaims).where(eq(seatClaims.orderId, hold.value.orderId));
  if (settleOut === 'REFUNDED') {
    expect(issued).toHaveLength(0);
    expect(claims).toHaveLength(0);
  } else {
    expect(issued).toHaveLength(2);
    expect(claims).toHaveLength(2);
  }
}

describe('package cancel and account deletion concurrency (Postgres)', () => {
  it('handles cancelling day 1 while paying a bundle without deadlock or over-refund', testCancelDayVsSettle);
  it('prevents double refund on concurrent cancelPackageOrder double-submit', testDoubleSubmitPackageCancel);
  it('handles DELETE FROM users during bundle settlePayment without dangling tickets', testDeleteUserDuringSettle);
});
