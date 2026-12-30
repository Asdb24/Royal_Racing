import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays, refunds, tickets } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { dbNow, seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import { createOutboxHandlers, type Mailer } from '@/modules/mail';
import { enqueue, listDeadJobs, retryDeadJob, runOutbox } from '@/modules/outbox';
import {
  applyRefundWebhookEvent,
  dispatchRefundToGateway,
  listFailedRefunds,
  refundOrder,
  retryFailedRefund,
} from './refunds';
import { settlePayment } from './settle';
import { holdAndCreatePayment, makeSucceededEvent, resetPhase4State, seedAdminActor } from './settle-test-fixtures';
import { createSimulatorGateway, type SimulatorGatewayOptions } from './simulator';

let pgDb: PgTestDb;
let db: Db;
let fx: BookingPgFixture;

const noopMailer: Mailer = { send: async () => {} };
const makeGateway = (overrides: Partial<SimulatorGatewayOptions> = {}) =>
  createSimulatorGateway({ secret: 'x'.repeat(40), siteUrl: 'http://127.0.0.1', ...overrides });

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

afterAll(async () => {
  await pgDb.drop();
});

beforeEach(async () => {
  await resetPhase4State(db);
  fx = await seedBookingFixture(db, 10);
  const now = await dbNow(db);
  await db
    .update(raceDays)
    .set({ firstRaceAt: new Date(now.getTime() + 240 * 3_600_000) })
    .where(eq(raceDays.id, fx.raceDayId));
});

async function buySingleTicket(userIndex = 0) {
  const ref = `rec_${userIndex}`;
  const held = await holdAndCreatePayment(db, fx, {
    userIndex,
    seatIds: [fx.finishSeats[userIndex]!],
    gatewayRef: ref,
  });
  expect(
    await settlePayment(
      db,
      makeSucceededEvent({ eventId: `evt_${ref}`, gatewayRef: ref, amountMinor: held.payment.amountMinor }),
    ),
  ).toBe('PAID');
  const ticketRows = await db.select().from(tickets).where(eq(tickets.orderId, held.order.orderId));
  return { ...held, ticketRows };
}

describe('refund failure visibility and bank-reversal webhooks', () => {
  it('B: marks refund failed and retryable after outbox exhausts 8 attempts', async () => {
    const admin = await seedAdminActor(db);
    const purchase = await buySingleTicket(0);
    await refundOrder(db, admin, { orderId: purchase.order.orderId, note: 'test failure' });

    const handlers = createOutboxHandlers({
      db,
      mailer: noopMailer,
      gateways: {
        simulator: makeGateway({
          onRefund: async () => {
            throw new Error('down');
          },
        }),
      },
      siteUrl: 'http://127.0.0.1',
      verifySecret: 'y'.repeat(40),
      authSecret: 'a'.repeat(40),
    });

    let now = await dbNow(db);
    for (let i = 0; i < 12; i++) {
      now = new Date(now.getTime() + 3 * 3_600_000);
      await runOutbox(db, handlers, { now, limit: 100 });
    }

    const [refundRow] = await db.select().from(refunds);
    expect(refundRow?.status).toBe('failed');
    const failedList = await listFailedRefunds(db);
    expect(failedList).toHaveLength(1);
    expect((await retryFailedRefund(db, admin, refundRow!.id, { simulator: makeGateway() })).ok).toBe(true);
  });
});

describe('refund bank-reversal webhooks and stale attempt protection', () => {
  it('C: allows succeeded to failed transition when bank returns refund', async () => {
    const admin = await seedAdminActor(db);
    const purchase = await buySingleTicket(0);
    await refundOrder(db, admin, { orderId: purchase.order.orderId, note: 'bank bounce' });
    const [refundRow] = await db.select().from(refunds);
    await dispatchRefundToGateway(db, { simulator: makeGateway() }, { refundId: refundRow!.id });

    const [sentRefund] = await db.select().from(refunds);
    expect(sentRefund?.status).toBe('succeeded');

    const outcome = await applyRefundWebhookEvent(db, {
      gateway: 'simulator',
      eventId: 'rf_bounce_1',
      gatewayRef: sentRefund!.gatewayRef!,
      status: 'failed',
      reason: 'lost_or_stolen_card',
    });
    expect(outcome).toBe('UPDATED');
    expect(await listFailedRefunds(db)).toHaveLength(1);
    // M-3: late refund.succeeded on same ref reconciles failed -> succeeded.
    const lateSucceeded = await applyRefundWebhookEvent(db, {
      gateway: 'simulator', eventId: 'rf_late_ok_1', gatewayRef: sentRefund!.gatewayRef!, status: 'succeeded',
    });
    expect(lateSucceeded).toBe('UPDATED');
    expect((await db.select().from(refunds))[0]?.status).toBe('succeeded');
  });

  it('confirmed failure retry uses a new key and ignores stale webhooks for old gateway_ref', async () => {
    const admin = await seedAdminActor(db);
    const purchase = await buySingleTicket(0);
    await refundOrder(db, admin, { orderId: purchase.order.orderId, note: 'stale webhook' });
    const [refundRow] = await db.select().from(refunds);
    await dispatchRefundToGateway(db, { simulator: makeGateway() }, { refundId: refundRow!.id });
    const [sentRefund] = await db.select().from(refunds);
    await applyRefundWebhookEvent(db, {
      gateway: 'simulator', eventId: 'rf_bounce_2', gatewayRef: sentRefund!.gatewayRef!, status: 'failed', reason: 'bank_bounce',
    });

    const oldRef = sentRefund!.gatewayRef!;
    const retried = await retryFailedRefund(db, admin, refundRow!.id, {
      simulator: makeGateway({ onGetRefund: async (ref) => ({ ref, status: 'failed' }) }),
    });
    expect(retried.ok).toBe(true);
    if (!retried.ok) return;
    expect(retried.value.idempotencyKey).not.toBe(sentRefund!.key);

    await dispatchRefundToGateway(
      db,
      { simulator: makeGateway({ onRefund: async () => ({ ref: 'sim_re_attempt_2', status: 'sent' }) }) },
      { refundId: refundRow!.id, attempt: retried.value.attempt },
    );
    expect(await applyRefundWebhookEvent(db, {
      gateway: 'simulator', eventId: 'stale_old_fail', gatewayRef: oldRef, status: 'failed', reason: 'old_attempt',
    })).toBe('DUPLICATE');
    // M-3: stale old succeeded reconciles while current retry is still 'sent'.
    expect(await applyRefundWebhookEvent(db, {
      gateway: 'simulator', eventId: 'stale_old_ok', gatewayRef: oldRef, status: 'succeeded',
    })).toBe('UPDATED');
    expect((await db.select().from(refunds))[0]?.status).toBe('succeeded');
    expect((await db.select().from(refunds))[0]?.gatewayRef).toBe(oldRef);
    expect((await db.select().from(refunds))[0]?.previousGatewayRefs).toContain('sim_re_attempt_2');
  });
});

describe('refund idempotent timeout retry and dead outbox jobs', () => {
  it('reuses old key and adopts existing refund after timeout so gateway disburses money only once', async () => {
    const admin = await seedAdminActor(db);
    const purchase = await buySingleTicket(0);
    await refundOrder(db, admin, { orderId: purchase.order.orderId, note: 'timeout test' });
    const [refundRow] = await db.select().from(refunds);
    const originalKey = refundRow!.key;

    const ledger = new Map<string, { ref: string; status: 'succeeded'; amountMinor: number }>();
    let totalDisbursed = 0;
    let shouldTimeout = true;
    const flakyGateway = makeGateway({
      onRefund: async (input) => {
        if (!ledger.has(input.key)) {
          ledger.set(input.key, { ref: `re_ledger_${ledger.size + 1}`, status: 'succeeded', amountMinor: input.amountMinor });
          totalDisbursed += input.amountMinor;
        }
        if (shouldTimeout) throw new Error('ETIMEDOUT after remote refund succeeded');
        return ledger.get(input.key)!;
      },
      onFindRefundByKey: async (input) => {
        if (shouldTimeout) throw new Error('ETIMEDOUT during refund lookup');
        return ledger.get(input.key) ?? null;
      },
    });

    const handlers = createOutboxHandlers({
      db, mailer: noopMailer, gateways: { simulator: flakyGateway },
      siteUrl: 'http://127.0.0.1', verifySecret: 'y'.repeat(40), authSecret: 'a'.repeat(40),
    });

    let now = await dbNow(db);
    for (let i = 0; i < 10; i++) {
      now = new Date(now.getTime() + 3 * 3_600_000);
      await runOutbox(db, handlers, { now, limit: 100 });
    }
    expect(totalDisbursed).toBe(30000);
    expect((await db.select().from(refunds))[0]?.status).toBe('failed');
    expect((await db.select().from(refunds))[0]?.failureConfirmed).toBe(false);

    // M-3: retryFailedRefund checks the gateway outside the tx and reconciles without creating a second refund.
    shouldTimeout = false;
    const retried = await retryFailedRefund(db, admin, refundRow!.id, {
      simulator: makeGateway({
        onRefund: async () => {
          throw new Error('must not create a second refund when findRefundByKey finds it');
        },
        onFindRefundByKey: async (input) => ledger.get(input.key) ?? null,
      }),
    });
    expect(retried).toEqual({ ok: false, error: 'REFUND_ALREADY_SUCCEEDED' });
    expect(totalDisbursed).toBe(30000);
    expect((await db.select().from(refunds))[0]?.status).toBe('succeeded');
    expect((await db.select().from(refunds))[0]?.key).toBe(originalKey);
  });
});

describe('dead outbox job listing and retry', () => {
  it('lists and retries dead outbox jobs for mail, expire_payment, and send_refund', async () => {
    const admin = await seedAdminActor(db);
    const purchase = await buySingleTicket(0);
    await refundOrder(db, admin, { orderId: purchase.order.orderId, note: 'dead jobs' });
    await enqueue(db, { kind: 'order_paid_mail', payload: { orderId: purchase.order.orderId }, dedupeKey: 'dead_mail_test_1' });
    await enqueue(db, { kind: 'expire_payment', payload: { paymentId: 999, gateway: 'simulator', gatewayRef: 'sim_exp_dead' }, dedupeKey: 'dead_expire_test_1' });

    const failingHandlers = createOutboxHandlers({
      db,
      mailer: {
        send: async () => {
          throw new Error('SMTP offline');
        },
      },
      gateways: {
        simulator: {
          ...makeGateway({
            onRefund: async () => {
              throw new Error('gateway offline');
            },
          }),
          expire: async () => {
            throw new Error('expire offline');
          },
        },
      },
      siteUrl: 'http://127.0.0.1',
      verifySecret: 'y'.repeat(40),
      authSecret: 'a'.repeat(40),
    });

    let now = await dbNow(db);
    for (let i = 0; i < 10; i++) {
      now = new Date(now.getTime() + 3 * 3_600_000);
      await runOutbox(db, failingHandlers, { now, limit: 100 });
    }

    const dead = await listDeadJobs(db);
    expect(dead.length).toBeGreaterThanOrEqual(3);
    const deadMail = dead.find((j) => j.dedupeKey === 'dead_mail_test_1')!;
    const deadExpire = dead.find((j) => j.dedupeKey === 'dead_expire_test_1')!;
    const deadRefund = dead.find((j) => j.kind === 'send_refund')!;
    expect(deadMail && deadExpire && deadRefund).toBeTruthy();

    const lookupGw = makeGateway({ onGetRefund: async () => null, onFindRefundByKey: async () => null });
    expect((await retryDeadJob(db, admin, deadMail.id)).ok).toBe(true);
    expect((await retryDeadJob(db, admin, deadExpire.id)).ok).toBe(true);
    expect((await retryDeadJob(db, admin, deadRefund.id, { simulator: lookupGw })).ok).toBe(true);

    const healthyHandlers = createOutboxHandlers({
      db, mailer: noopMailer, gateways: { simulator: makeGateway() },
      siteUrl: 'http://127.0.0.1', verifySecret: 'y'.repeat(40), authSecret: 'a'.repeat(40),
    });
    await runOutbox(db, healthyHandlers, { now: new Date(now.getTime() + 60_000), limit: 100 });
    const retriedKeys = new Set([deadMail.dedupeKey, deadExpire.dedupeKey, deadRefund.dedupeKey]);
    expect((await listDeadJobs(db)).filter((j) => retriedKeys.has(j.dedupeKey))).toEqual([]);
    expect((await db.select().from(refunds))[0]?.status).toBe('succeeded');
  });
});
