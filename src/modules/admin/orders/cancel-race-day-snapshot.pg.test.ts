import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { orders, outbox, payments, raceDays, refunds, users } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { holdSeats } from '@/modules/booking';
import {
  dbNow,
  seedBookingFixture,
  type BookingPgFixture,
} from '@/modules/booking/hold-test-fixtures';
import type { Viewer } from '@/modules/identity';
import { OUTBOX_MAX_ATTEMPTS } from '@/modules/outbox';
import { settlePayment } from '@/modules/payments';
import {
  holdAndCreatePayment,
  makeSucceededEvent,
  resetPhase4State,
} from '@/modules/payments/settle-test-fixtures';
import { adminCancelRaceDay, previewCancelRaceDay } from './cancel-race-day';
import { getAdminRecoveryData } from './recovery';

let pgDb: PgTestDb;
let db: Db;
let fx: BookingPgFixture;
let admin: Viewer;

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

beforeEach(async () => {
  await resetPhase4State(db);
  fx = await seedBookingFixture(db, 4);
  const now = await dbNow(db);
  await db
    .update(raceDays)
    .set({ firstRaceAt: new Date(now.getTime() + 10 * 86_400_000), gateOpen: true })
    .where(eq(raceDays.id, fx.raceDayId));
  await db
    .insert(users)
    .values({
      id: 'u-admin-snap',
      name: 'Snap Admin',
      email: 'snap-admin@example.com',
      emailVerified: true,
      role: 'admin',
      locale: 'en',
    })
    .onConflictDoNothing();
  admin = {
    id: 'u-admin-snap',
    name: 'Snap Admin',
    email: 'snap-admin@example.com',
    emailVerified: true,
    role: 'admin',
    locale: 'en',
  };
});

afterAll(async () => {
  await pgDb.drop();
});

async function createPaidOrder(seatIdx: number, gatewayRef: string) {
  const held = await holdAndCreatePayment(db, fx, {
    userIndex: seatIdx,
    seatIds: [fx.finishSeats[seatIdx]!],
    gatewayRef,
  });
  const outcome = await settlePayment(
    db,
    makeSucceededEvent({
      eventId: `ev_${gatewayRef}`,
      gatewayRef,
      amountMinor: held.order.totalMinor,
    }),
  );
  expect(outcome).toBe('PAID');
  const [ord] = await db.select().from(orders).where(eq(orders.id, held.order.orderId));
  return ord!;
}

async function readCancelPreview() {
  const res = await previewCancelRaceDay(db, admin, fx.raceDayId);
  if (!res.ok || !res.value) throw new Error('expected a cancel preview');
  const { pendingOrders, refundableOrders, totalsByCurrency, venue } = res.value;
  return {
    venueName: venue.nameEn,
    snapshot: {
      pendingOrders,
      refundableOrders,
      totalsByCurrency: totalsByCurrency.map(({ currency, amountMinor }) => ({
        currency,
        amountMinor,
      })),
    },
  };
}

function cancelWith(preview: Awaited<ReturnType<typeof readCancelPreview>>) {
  return adminCancelRaceDay(db, admin, {
    raceDayId: fx.raceDayId,
    confirmVenueName: preview.venueName,
    note: 'Weather',
    expectedSnapshot: preview.snapshot,
  });
}

describe('adminCancelRaceDay expectedSnapshot guard', () => {
  it('cancels when nothing changed since the preview', async () => {
    await createPaidOrder(0, 'snap_same_1');
    const res = await cancelWith(await readCancelPreview());
    expect(res).toMatchObject({ ok: true, value: { refundedOrders: 1 } });
  });

  it('rolls back with PREVIEW_CHANGED when a paid order arrives after the preview', async () => {
    await createPaidOrder(0, 'snap_paid_1');
    const preview = await readCancelPreview();
    await createPaidOrder(1, 'snap_paid_2');
    expect(await cancelWith(preview)).toMatchObject({
      ok: false,
      error: { code: 'PREVIEW_CHANGED', latest: { refundableOrders: 2 } },
    });
    const [dayAfterPaid] = await db.select().from(raceDays).where(eq(raceDays.id, fx.raceDayId));
    expect(dayAfterPaid?.status).toBe('on_sale');
    expect(dayAfterPaid?.gateOpen).toBe(true);
    expect(await db.select().from(refunds)).toHaveLength(0);
  });

  it('rolls back with PREVIEW_CHANGED when a pending order arrives after the preview', async () => {
    const preview = await readCancelPreview();
    await holdSeats(db, {
      userId: fx.userIds[2]!,
      raceDayId: fx.raceDayId,
      seatIds: [fx.finishSeats[2]!],
      locale: 'en',
    });
    expect(await cancelWith(preview)).toMatchObject({
      ok: false,
      error: { code: 'PREVIEW_CHANGED', latest: { pendingOrders: 1 } },
    });
    const [dayAfterPending] = await db.select().from(raceDays).where(eq(raceDays.id, fx.raceDayId));
    expect(dayAfterPending?.status).toBe('on_sale');
  });
});

describe('adminCancelRaceDay malformed or resumed snapshots', () => {
  it('rejects negative/malformed expectedTotals sentinels instead of ignoring them', async () => {
    const previewRes = await previewCancelRaceDay(db, admin, fx.raceDayId);
    if (!previewRes.ok || !previewRes.value) throw new Error('expected preview');
    const res = await adminCancelRaceDay(db, admin, {
      raceDayId: fx.raceDayId,
      confirmVenueName: previewRes.value.venue.nameEn,
      note: 'Tampered snapshot',
      expectedSnapshot: {
        pendingOrders: 0,
        refundableOrders: 0,
        totalsByCurrency: [{ currency: 'JPY', amountMinor: -1 }],
      },
    });
    expect(res.ok).toBe(false);
    if (!res.ok && typeof res.error === 'object') {
      expect(res.error.code).toBe('PREVIEW_CHANGED');
    }
    const [dayRow] = await db.select().from(raceDays).where(eq(raceDays.id, fx.raceDayId));
    expect(dayRow?.status).toBe('on_sale');
  });

  it('allows resuming an already-cancelled race day even when expectedSnapshot mismatches', async () => {
    await createPaidOrder(0, 'snap_resume_1');
    const previewRes = await previewCancelRaceDay(db, admin, fx.raceDayId);
    if (!previewRes.ok || !previewRes.value) throw new Error('expected preview');
    await db
      .update(raceDays)
      .set({ status: 'cancelled', gateOpen: false })
      .where(eq(raceDays.id, fx.raceDayId));

    const res = await adminCancelRaceDay(db, admin, {
      raceDayId: fx.raceDayId,
      confirmVenueName: previewRes.value.venue.nameEn,
      note: 'Resume cancellation',
      expectedSnapshot: { pendingOrders: 99, refundableOrders: 99, totalsByCurrency: [] },
    });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.refundedOrders).toBe(1);
  });
});

describe('admin recovery order codes', () => {
  it('resolves deadJobOrderCodes from both payload.orderId and payload.refundId', async () => {
    const ord = await createPaidOrder(0, 'snap_rec_1');
    const [payRow] = await db
      .select({ id: payments.id })
      .from(payments)
      .where(eq(payments.orderId, ord.id))
      .limit(1);
    const paymentId = payRow!.id;
    const [ref] = await db
      .insert(refunds)
      .values({
        paymentId,
        orderId: ord.id,
        amountMinor: 1000,
        reason: 'admin',
        key: `snap_ref_${ord.id}`,
        status: 'failed',
      })
      .returning();
    const [jobOrd] = await db
      .insert(outbox)
      .values({
        kind: 'order_paid_mail',
        payload: { orderId: ord.id },
        dedupeKey: `snap_mail_${ord.id}`,
        attempts: OUTBOX_MAX_ATTEMPTS,
      })
      .returning();
    const [jobRef] = await db
      .insert(outbox)
      .values({
        kind: 'send_refund',
        payload: { refundId: ref!.id },
        dedupeKey: `snap_send_ref_${ref!.id}`,
        attempts: OUTBOX_MAX_ATTEMPTS,
      })
      .returning();

    const rec = await getAdminRecoveryData(db, admin, {});
    expect(rec.ok).toBe(true);
    if (!rec.ok) return;
    expect(rec.value.deadJobOrderCodes?.[jobOrd!.id]).toBe(ord.code);
    expect(rec.value.deadJobOrderCodes?.[jobRef!.id]).toBe(ord.code);
  });
});
