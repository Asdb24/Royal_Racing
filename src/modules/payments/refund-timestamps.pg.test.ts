import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { outbox, payments, raceDays, refunds } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { dbNow, seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import type { Viewer } from '@/modules/identity';
import { OUTBOX_MAX_ATTEMPTS, retryDeadJob, runOutbox } from '@/modules/outbox';
import {
  applyRefundWebhookEvent,
  createSimulatorGateway,
  dispatchRefundToGateway,
  getOrderView,
  refundOrder,
  retryFailedRefund,
  settlePayment,
} from '@/modules/payments';
import { holdAndCreatePayment, makeSucceededEvent, resetPhase4State, seedAdminActor } from './settle-test-fixtures';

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
  admin = await seedAdminActor(db);
  const now = await dbNow(db);
  await db
    .update(raceDays)
    .set({ firstRaceAt: new Date(now.getTime() + 10 * 86_400_000) })
    .where(eq(raceDays.id, fx.raceDayId));
});

afterAll(async () => {
  await pgDb.drop();
});

async function buySingleTicket(userIndex: number, ref: string) {
  const held = await holdAndCreatePayment(db, fx, {
    userIndex,
    seatIds: [fx.finishSeats[userIndex]!],
    gatewayRef: ref,
  });
  const outcome = await settlePayment(
    db,
    makeSucceededEvent({ eventId: `ev_${ref}`, gatewayRef: ref, amountMinor: held.order.totalMinor }),
  );
  expect(outcome).toBe('PAID');
  return held.order;
}

describe('refund timestamps across all status transitions', () => {
  it('sets succeeded_at on dispatch success and keeps timestamps null on queued insert', async () => {
    const ord = await buySingleTicket(0, 'rts_ok_1');
    const refRes = await refundOrder(db, admin, { orderId: ord.orderId, note: 'ok refund' });
    expect(refRes.ok).toBe(true);

    const [queued] = await db.select().from(refunds).where(eq(refunds.orderId, ord.orderId));
    expect(queued?.status).toBe('queued');
    expect(queued?.succeededAt).toBeNull();
    expect(queued?.lastFailedAt).toBeNull();

    const gw = createSimulatorGateway({
      secret: 's'.repeat(32),
      siteUrl: 'http://127.0.0.1:3100',
    });
    const dispatched = await dispatchRefundToGateway(db, { simulator: gw }, { refundId: queued!.id });
    expect(dispatched).toBe('succeeded');

    const [done] = await db.select().from(refunds).where(eq(refunds.id, queued!.id));
    expect(done?.status).toBe('succeeded');
    expect(done?.succeededAt).toBeInstanceOf(Date);
    expect(done?.lastFailedAt).toBeNull();

    const view = await getOrderView(db, { userId: fx.userIds[0]!, code: ord.code });
    expect(view?.refunds[0]?.succeededAt).toBeInstanceOf(Date);
    expect(view?.refunds[0]?.lastFailedAt).toBeNull();
  });

  it('sets last_failed_at on dispatch failure, preserves it on retry, then sets succeeded_at', async () => {
    const ord = await buySingleTicket(0, 'rts_fail_retry');
    await refundOrder(db, admin, { orderId: ord.orderId, note: 'flaky refund' });
    const [initial] = await db.select().from(refunds).where(eq(refunds.orderId, ord.orderId));

    const failingGw = createSimulatorGateway({
      secret: 's'.repeat(32),
      siteUrl: 'http://127.0.0.1:3100',
      onRefund: async () => ({ ref: 're_fail_1', status: 'failed' }),
    });
    expect(await dispatchRefundToGateway(db, { simulator: failingGw }, { refundId: initial!.id })).toBe('failed');
    const [failed] = await db.select().from(refunds).where(eq(refunds.id, initial!.id));
    expect(failed?.lastFailedAt).toBeInstanceOf(Date);
    expect(failed?.succeededAt).toBeNull();

    const failedAt = failed!.lastFailedAt!.getTime();
    expect((await retryFailedRefund(db, admin, initial!.id, { simulator: failingGw })).ok).toBe(true);
    const [requeued] = await db.select().from(refunds).where(eq(refunds.id, initial!.id));
    expect(requeued?.status).toBe('queued');
    expect(requeued?.lastFailedAt?.getTime()).toBe(failedAt);

    const okGw = createSimulatorGateway({
      secret: 's'.repeat(32),
      siteUrl: 'http://127.0.0.1:3100',
      onRefund: async () => ({ ref: 're_ok_2', status: 'succeeded' }),
    });
    expect(await dispatchRefundToGateway(db, { simulator: okGw }, { refundId: initial!.id, attempt: 2 })).toBe('succeeded');
    const [finalRow] = await db.select().from(refunds).where(eq(refunds.id, initial!.id));
    expect(finalRow?.status).toBe('succeeded');
    expect(finalRow?.succeededAt).toBeInstanceOf(Date);
    expect(finalRow?.lastFailedAt?.getTime()).toBe(failedAt);
  });
});

function makeFailingRefundHandlers() {
  return {
    order_paid_mail: async () => {},
    late_refund_mail: async () => {},
    ticket_cancelled_mail: async () => {},
    transfer_invite_mail: async () => {},
    transfer_accepted_mail: async () => {},
    transfer_recalled_mail: async () => {},
    transfer_returned_mail: async () => {},
    transfer_cancelled_mail: async () => {},
    ballot_won_mail: async () => {},
    ballot_lost_mail: async () => {},
    ballot_expired_mail: async () => {},
    dispatch_race_alerts: async () => {},
    race_alert_mail: async () => {},
    advance_waitlist: async () => {},
    waitlist_offer_mail: async () => {},
    waitlist_skipped_mail: async () => {},
    waitlist_cancelled_mail: async () => {},
    resale_sold_mail: async () => {},
    expire_payment: async () => {},
    send_refund: async () => {
      throw new Error('gateway timeout');
    },
  };
}

describe('refund timestamps via outbox and webhooks', () => {
  it('sets last_failed_at when outbox dead-letters send_refund and preserves it on retryDeadJob', async () => {
    const ord = await buySingleTicket(0, 'rts_dead');
    await refundOrder(db, admin, { orderId: ord.orderId, note: 'dead refund' });
    const [initial] = await db.select().from(refunds).where(eq(refunds.orderId, ord.orderId));
    await db.update(outbox).set({ attempts: OUTBOX_MAX_ATTEMPTS - 1 }).where(eq(outbox.kind, 'send_refund'));

    await runOutbox(db, makeFailingRefundHandlers());

    const [failed] = await db.select().from(refunds).where(eq(refunds.id, initial!.id));
    expect(failed?.status).toBe('failed');
    expect(failed?.lastFailedAt).toBeInstanceOf(Date);

    const [deadJob] = await db.select().from(outbox).where(eq(outbox.kind, 'send_refund'));
    const retryRes = await retryDeadJob(db, admin, deadJob!.id, { simulator: createSimulatorGateway({ secret: 's'.repeat(32), siteUrl: 'http://127.0.0.1:3100' }) });
    expect(retryRes.ok).toBe(true);

    const [requeued] = await db.select().from(refunds).where(eq(refunds.id, initial!.id));
    expect(requeued?.status).toBe('queued');
    expect(requeued?.lastFailedAt?.getTime()).toBe(failed!.lastFailedAt!.getTime());
  });

  it('updates succeeded_at and last_failed_at on refund webhooks including bank reversal', async () => {
    const ord = await buySingleTicket(0, 'rts_wh');
    await refundOrder(db, admin, { orderId: ord.orderId, note: 'webhook refund' });
    const [initial] = await db.select().from(refunds).where(eq(refunds.orderId, ord.orderId));
    const sentGw = createSimulatorGateway({
      secret: 's'.repeat(32),
      siteUrl: 'http://127.0.0.1:3100',
      onRefund: async () => ({ ref: 're_sent_wh', status: 'sent' }),
    });
    expect(await dispatchRefundToGateway(db, { simulator: sentGw }, { refundId: initial!.id })).toBe('sent');

    expect(await applyRefundWebhookEvent(db, {
      gateway: 'simulator', eventId: 'ev_rf_ok', gatewayRef: 're_sent_wh', status: 'succeeded',
    })).toBe('UPDATED');
    const [afterOk] = await db.select().from(refunds).where(eq(refunds.id, initial!.id));
    expect(afterOk?.status).toBe('succeeded');
    expect(afterOk?.succeededAt).toBeInstanceOf(Date);

    expect(await applyRefundWebhookEvent(db, {
      gateway: 'simulator', eventId: 'ev_rf_bounce', gatewayRef: 're_sent_wh', status: 'failed', reason: 'bank_bounce',
    })).toBe('UPDATED');
    const [afterBounce] = await db.select().from(refunds).where(eq(refunds.id, initial!.id));
    expect(afterBounce?.status).toBe('failed');
    expect(afterBounce?.lastFailedAt).toBeInstanceOf(Date);
    expect(afterBounce?.succeededAt).toBeNull();
  });
});

describe('refund timestamps for late payment refunds', () => {
  it('leaves legacy late_payment insert timestamps null and reads null succeededAt honestly', async () => {
    const held = await holdAndCreatePayment(db, fx, {
      userIndex: 1,
      seatIds: [fx.finishSeats[1]!],
      gatewayRef: 'rts_late',
    });
    await db.execute(sql`UPDATE orders SET status = 'cancelled' WHERE id = ${held.order.orderId}`);
    const out = await settlePayment(
      db,
      makeSucceededEvent({ eventId: 'ev_rts_late', gatewayRef: 'rts_late', amountMinor: held.order.totalMinor }),
    );
    expect(out).toBe('REFUNDED');
    const [refRow] = await db.select().from(refunds).where(eq(refunds.orderId, held.order.orderId));
    expect(refRow?.status).toBe('queued');
    expect(refRow?.succeededAt).toBeNull();
    expect(refRow?.lastFailedAt).toBeNull();

    const [payRow] = await db.select().from(payments).where(eq(payments.orderId, held.order.orderId));
    expect(payRow?.status).toBe('succeeded');
  });
});
