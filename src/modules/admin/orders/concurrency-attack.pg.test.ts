import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { queryRows, type Db } from '@/db/client';
import * as schema from '@/db/schema';
import { orders, payments, raceDays, refunds, tickets, users } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { dbNow, seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import { checkIn } from '@/modules/gate';
import type { Viewer } from '@/modules/identity';
import { settlePayment } from '@/modules/payments';
import { holdAndCreatePayment, makeSucceededEvent, resetPhase4State } from '@/modules/payments/settle-test-fixtures';
import { cancelTicket } from '@/modules/tickets';
import { adminCancelRaceDay, previewCancelRaceDay } from './cancel-race-day';
import { adminRefundOrder } from './refund';

const GATE_SECRET = 'attack-gate-secret-0123456789abcdefgh';

let pgDb: PgTestDb;
let db: Db;
let fx: BookingPgFixture;
let admin1: Viewer;
let admin2: Viewer;
let gateStaffId: string;

function isDeadlockError(err: unknown): boolean {
  let cur: unknown = err;
  while (cur && typeof cur === 'object') {
    if ((cur as { code?: string }).code === '40P01') return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

async function withConn<T>(fn: (cdb: Db) => Promise<T>): Promise<T> {
  const client = await pgDb.pool.connect();
  const cdb = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  try {
    return await fn(cdb);
  } finally {
    client.release();
  }
}

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

afterAll(async () => {
  await pgDb.drop();
});

beforeEach(async () => {
  await db.execute(sql`TRUNCATE TABLE check_ins RESTART IDENTITY CASCADE`);
  await resetPhase4State(db);
  fx = await seedBookingFixture(db, 20);
  const now = await dbNow(db);
  await db
    .update(raceDays)
    .set({ firstRaceAt: new Date(now.getTime() + 10 * 86_400_000), gateOpen: true })
    .where(eq(raceDays.id, fx.raceDayId));
  await db.insert(users).values([
    { id: 'u-atk-admin-1', name: 'Admin One', email: 'atk-a1@example.com', emailVerified: true, role: 'admin', locale: 'en' },
    { id: 'u-atk-admin-2', name: 'Admin Two', email: 'atk-a2@example.com', emailVerified: true, role: 'admin', locale: 'en' },
  ]);
  await db.update(users).set({ role: 'gate' }).where(eq(users.id, fx.userIds[19]!));
  admin1 = { id: 'u-atk-admin-1', name: 'Admin One', email: 'atk-a1@example.com', emailVerified: true, role: 'admin', locale: 'en' };
  admin2 = { id: 'u-atk-admin-2', name: 'Admin Two', email: 'atk-a2@example.com', emailVerified: true, role: 'admin', locale: 'en' };
  gateStaffId = fx.userIds[19]!;
});

async function buySeats(userIndex: number, seatIndices: number[], ref: string) {
  const held = await holdAndCreatePayment(db, fx, {
    userIndex,
    seatIds: seatIndices.map((idx) => fx.finishSeats[idx]!),
    gatewayRef: ref,
  });
  const outcome = await settlePayment(
    db,
    makeSucceededEvent({ eventId: `evt_${ref}`, gatewayRef: ref, amountMinor: held.order.totalMinor }),
  );
  if (outcome !== 'PAID') throw new Error(`Expected PAID, got ${outcome}`);
  const tRows = await db.select().from(tickets).where(eq(tickets.orderId, held.order.orderId));
  return { ...held, tickets: tRows };
}

async function assertCancelledDayInvariants(raceDayId: number) {
  const perOrder = await queryRows<{
    order_id: number;
    paid_minor: string;
    refunded_minor: string;
  }>(
    db,
    sql`
      SELECT
        o.id AS order_id,
        COALESCE((SELECT sum(p.amount_minor) FROM payments p WHERE p.order_id = o.id AND p.status = 'succeeded'), 0)::text AS paid_minor,
        COALESCE((SELECT sum(r.amount_minor) FROM refunds r WHERE r.order_id = o.id), 0)::text AS refunded_minor
      FROM orders o
      WHERE o.race_day_id = ${raceDayId}
    `,
  );
  for (const row of perOrder) {
    const paid = Number(row.paid_minor);
    const refunded = Number(row.refunded_minor);
    expect(refunded, `order ${row.order_id} must not be over-refunded`).toBeLessThanOrEqual(paid);
    expect(refunded, `order ${row.order_id} must be refunded 100%`).toBe(paid);
  }
  const validRows = await queryRows<{ valid_tickets: number }>(
    db,
    sql`SELECT count(*)::int AS valid_tickets FROM tickets WHERE race_day_id = ${raceDayId} AND status = 'valid'`,
  );
  expect(Number(validRows[0]?.valid_tickets ?? 0), 'zero valid tickets after cancel').toBe(0);
  const pendingRows = await queryRows<{ pending_orders: number }>(
    db,
    sql`SELECT count(*)::int AS pending_orders FROM orders WHERE race_day_id = ${raceDayId} AND status = 'pending'`,
  );
  expect(Number(pendingRows[0]?.pending_orders ?? 0), 'zero pending orders after cancel').toBe(0);
  const claimRows = await queryRows<{ active_claims: number }>(
    db,
    sql`SELECT count(*)::int AS active_claims FROM seat_claims WHERE race_day_id = ${raceDayId}`,
  );
  expect(Number(claimRows[0]?.active_claims ?? 0), 'zero active seat claims after cancel').toBe(0);
}

describe('p5-ops concurrency attacks on PostgreSQL', () => {
  it('cancelRaceDay concurrent with settlePayment, customer cancelTicket, and gate checkIn preserves money and ticket invariants', async () => {
    const previewRes = await previewCancelRaceDay(db, admin1, fx.raceDayId);
    if (!previewRes.ok || !previewRes.value) throw new Error('expected preview');
    const venueName = previewRes.value.venue.nameEn;

    const pending = await holdAndCreatePayment(db, fx, {
      userIndex: 0,
      seatIds: [fx.finishSeats[0]!],
      gatewayRef: 'atk_pend_settle',
    });
    const paidCancel = await buySeats(1, [1, 2], 'atk_self_cxl');
    const paidScan = await buySeats(2, [3], 'atk_gate_scan');
    const paidExtra = await buySeats(3, [4], 'atk_extra_paid');

    const deadlocks: unknown[] = [];
    const run = async (fn: (cdb: Db) => Promise<unknown>) => {
      try {
        return await withConn(fn);
      } catch (err) {
        if (isDeadlockError(err)) {
          deadlocks.push(err);
          return null;
        }
        throw err;
      }
    };

    await Promise.all([
      run((cdb) => settlePayment(cdb, makeSucceededEvent({ eventId: 'atk_e_pend', gatewayRef: pending.payment.gatewayRef, amountMinor: pending.order.totalMinor }))),
      run((cdb) => cancelTicket(cdb, { userId: paidCancel.userId, ticketCode: paidCancel.tickets[0]!.code, expectedAmountMinor: 30000 })),
      run((cdb) => checkIn(cdb, { code: paidScan.tickets[0]!.code, raceDayId: fx.raceDayId, gate: 'Main', staffId: gateStaffId, ticketSecret: GATE_SECRET })),
      run((cdb) => adminCancelRaceDay(cdb, admin1, { raceDayId: fx.raceDayId, confirmVenueName: venueName, note: 'Storm attack' })),
    ]);
    expect(deadlocks).toHaveLength(0);

    // Finish any order whose payment settled after cancellation started.
    const resumed = await adminCancelRaceDay(db, admin1, { raceDayId: fx.raceDayId, confirmVenueName: venueName, note: 'Storm resume' });
    expect(resumed.ok).toBe(true);
    expect(paidExtra.order.orderId).toBeGreaterThan(0);
    await assertCancelledDayInvariants(fx.raceDayId);
    const allTickets = await db.select().from(tickets).where(eq(tickets.raceDayId, fx.raceDayId));
    expect(allTickets.every((t) => t.status === 'cancelled')).toBe(true);
  });
});

describe('concurrent admin operations on PostgreSQL', () => {
  it('two admins concurrently cancelling the same race day never deadlock or double-refund', async () => {
    const previewRes = await previewCancelRaceDay(db, admin1, fx.raceDayId);
    if (!previewRes.ok || !previewRes.value) throw new Error('expected preview');
    const venueName = previewRes.value.venue.nameEn;

    for (let i = 0; i < 8; i++) {
      await buySeats(i, [i], `atk_2adm_paid_${i}`);
    }
    await holdAndCreatePayment(db, fx, { userIndex: 8, seatIds: [fx.finishSeats[8]!], gatewayRef: 'atk_2adm_pend_1' });
    await holdAndCreatePayment(db, fx, { userIndex: 9, seatIds: [fx.finishSeats[9]!], gatewayRef: 'atk_2adm_pend_2' });

    const [r1, r2] = await Promise.all([
      withConn((cdb) => adminCancelRaceDay(cdb, admin1, { raceDayId: fx.raceDayId, confirmVenueName: venueName, note: 'Admin 1 cancel' })),
      withConn((cdb) => adminCancelRaceDay(cdb, admin2, { raceDayId: fx.raceDayId, confirmVenueName: venueName, note: 'Admin 2 cancel' })),
    ]);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    await assertCancelledDayInvariants(fx.raceDayId);
    expect(await db.select().from(refunds)).toHaveLength(8);
  });

  it('two admins concurrently refunding the same order succeed strictly once', async () => {
    const bought = await buySeats(0, [0], 'atk_2adm_ref');
    const amount = bought.order.totalMinor;
    const [r1, r2] = await Promise.all([
      withConn((cdb) => adminRefundOrder(cdb, admin1, { orderId: bought.order.orderId, expectedAmountMinor: amount, note: 'Admin 1 refund' })),
      withConn((cdb) => adminRefundOrder(cdb, admin2, { orderId: bought.order.orderId, expectedAmountMinor: amount, note: 'Admin 2 refund' })),
    ]);
    const okCount = [r1, r2].filter((r) => r.ok).length;
    const failCount = [r1, r2].filter((r) => !r.ok).length;
    expect(okCount).toBe(1);
    expect(failCount).toBe(1);
    const failed = [r1, r2].find((r) => !r.ok);
    expect(failed && !failed.ok && (failed.error === 'ALREADY_REFUNDED' || failed.error === 'NOT_REFUNDABLE')).toBe(true);
    expect(await db.select().from(refunds)).toHaveLength(1);
    const [ord] = await db.select().from(orders).where(eq(orders.id, bought.order.orderId));
    expect(ord?.status).toBe('refunded');
    const [pay] = await db.select().from(payments).where(eq(payments.orderId, bought.order.orderId));
    expect(pay?.amountMinor).toBe(amount);
  });

  it('one admin refunding two orders at once, each clicked twice, refunds both once without a deadlock', async () => {
    const bought = [await buySeats(0, [0], 'atk_same_a'), await buySeats(1, [1], 'atk_same_b')];
    const refund = ({ order }: (typeof bought)[number]) =>
      withConn((cdb) => adminRefundOrder(cdb, admin1, { orderId: order.orderId, expectedAmountMinor: order.totalMinor, note: 'Refund' }));
    const results = await Promise.all([...bought, ...bought].map(refund));
    expect(results.filter((r) => r.ok)).toHaveLength(2);
    expect(await db.select().from(refunds)).toHaveLength(2);
    const statuses = await db.select({ status: orders.status }).from(orders);
    expect(statuses.map((o) => o.status)).toEqual(['refunded', 'refunded']);
  });
});
