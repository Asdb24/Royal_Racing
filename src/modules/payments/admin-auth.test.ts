import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { outbox, raceDays, refunds, users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import type { Viewer } from '@/modules/identity';
import { OUTBOX_MAX_ATTEMPTS, retryDeadJob } from '@/modules/outbox';
import { cancelRaceDay, reconcileCancelledRaceDay, refundOrder, retryFailedRefund } from './refunds';
import { settlePayment } from './settle';
import { holdAndCreatePayment, makeSucceededEvent } from './settle-test-fixtures';
import { createSimulatorGateway } from './simulator';

let db: Db;
let fx: BookingPgFixture;
let admin: Viewer;
let customer: Viewer;
let gate: Viewer;
let unverifiedAdmin: Viewer;

const sim = createSimulatorGateway({
  secret: 'a'.repeat(40),
  siteUrl: 'http://127.0.0.1',
  onGetRefund: async () => null,
  onFindRefundByKey: async () => null,
});

function toViewer(row: typeof users.$inferSelect): Viewer {
  return {
    id: row.id, name: row.name, email: row.email,
    emailVerified: row.emailVerified, role: row.role, locale: row.locale,
  };
}

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedBookingFixture(db, 3);
  const inserted = await db.insert(users).values([
    { id: 'auth-admin', name: 'Admin', email: 'auth-admin@example.com', emailVerified: true, role: 'admin' },
    { id: 'auth-cust', name: 'Customer', email: 'auth-cust@example.com', emailVerified: true, role: 'customer' },
    { id: 'auth-gate', name: 'Gate', email: 'auth-gate@example.com', emailVerified: true, role: 'gate' },
    { id: 'auth-unv', name: 'Unverified', email: 'auth-unv@example.com', emailVerified: false, role: 'admin' },
  ]).returning();
  admin = toViewer(inserted[0]!);
  customer = toViewer(inserted[1]!);
  gate = toViewer(inserted[2]!);
  unverifiedAdmin = toViewer(inserted[3]!);
});

async function seedPaidOrderAndFailedRefund() {
  const held = await holdAndCreatePayment(db, fx, { userIndex: 0, seatIds: [fx.finishSeats[0]!], gatewayRef: 'auth_p1' });
  await settlePayment(db, makeSucceededEvent({ eventId: 'evt_auth_p1', gatewayRef: 'auth_p1', amountMinor: held.payment.amountMinor }));
  const r = await refundOrder(db, admin, { orderId: held.order.orderId, note: 'setup' });
  if (!r.ok || !r.value.refundId) throw new Error('setup refund failed');
  await db.update(refunds).set({ status: 'failed', failureConfirmed: false }).where(eq(refunds.id, r.value.refundId));
  await db.update(outbox).set({ attempts: OUTBOX_MAX_ATTEMPTS }).where(eq(outbox.dedupeKey, `send_refund:${r.value.refundId}:1`));
  const [deadJob] = await db.select().from(outbox).where(eq(outbox.dedupeKey, `send_refund:${r.value.refundId}:1`));
  return { orderId: held.order.orderId, refundId: r.value.refundId, deadJobId: deadJob!.id };
}

describe('M-6 admin role enforcement on refund and cancel operations', () => {
  it('enforces auth on refundOrder', async () => {
    const held = await holdAndCreatePayment(db, fx, { userIndex: 0, seatIds: [fx.finishSeats[0]!], gatewayRef: 'auth_r1' });
    await settlePayment(db, makeSucceededEvent({ eventId: 'evt_auth_r1', gatewayRef: 'auth_r1', amountMinor: held.payment.amountMinor }));
    expect(await refundOrder(db, null, { orderId: held.order.orderId, note: 'n' })).toEqual({ ok: false, error: 'UNAUTHENTICATED' });
    expect(await refundOrder(db, customer, { orderId: held.order.orderId, note: 'n' })).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(await refundOrder(db, gate, { orderId: held.order.orderId, note: 'n' })).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(await refundOrder(db, unverifiedAdmin, { orderId: held.order.orderId, note: 'n' })).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect((await refundOrder(db, admin, { orderId: held.order.orderId, note: 'n' })).ok).toBe(true);
  });

  it('enforces auth on cancelRaceDay and restricts reconcileCancelledRaceDay to already-cancelled days', async () => {
    expect(await cancelRaceDay(db, null, { raceDayId: fx.raceDayId, note: 'n' })).toEqual({ ok: false, error: 'UNAUTHENTICATED' });
    expect(await cancelRaceDay(db, customer, { raceDayId: fx.raceDayId, note: 'n' })).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(await cancelRaceDay(db, gate, { raceDayId: fx.raceDayId, note: 'n' })).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(await cancelRaceDay(db, unverifiedAdmin, { raceDayId: fx.raceDayId, note: 'n' })).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect((await reconcileCancelledRaceDay(db, { raceDayId: fx.raceDayId, note: 'sys' })).ok).toBe(false);

    expect((await cancelRaceDay(db, admin, { raceDayId: fx.raceDayId, note: 'storm' })).ok).toBe(true);
    expect((await db.select().from(raceDays).where(eq(raceDays.id, fx.raceDayId)))[0]?.status).toBe('cancelled');
    expect((await reconcileCancelledRaceDay(db, { raceDayId: fx.raceDayId, note: 'sys' })).ok).toBe(true);
  });

  it('enforces auth on retryFailedRefund and retryDeadJob', async () => {
    const { refundId, deadJobId } = await seedPaidOrderAndFailedRefund();
    expect(await retryFailedRefund(db, null, refundId, { simulator: sim })).toEqual({ ok: false, error: 'UNAUTHENTICATED' });
    expect(await retryFailedRefund(db, customer, refundId, { simulator: sim })).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(await retryFailedRefund(db, gate, refundId, { simulator: sim })).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(await retryFailedRefund(db, unverifiedAdmin, refundId, { simulator: sim })).toEqual({ ok: false, error: 'FORBIDDEN' });

    expect(await retryDeadJob(db, null, deadJobId, { simulator: sim })).toEqual({ ok: false, error: 'UNAUTHENTICATED' });
    expect(await retryDeadJob(db, customer, deadJobId, { simulator: sim })).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(await retryDeadJob(db, gate, deadJobId, { simulator: sim })).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(await retryDeadJob(db, unverifiedAdmin, deadJobId, { simulator: sim })).toEqual({ ok: false, error: 'FORBIDDEN' });

    expect((await retryDeadJob(db, admin, deadJobId, { simulator: sim })).ok).toBe(true);
  });
});
