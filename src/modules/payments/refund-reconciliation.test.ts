import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { outbox, payments, refunds, users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import type { Viewer } from '@/modules/identity';
import { OUTBOX_MAX_ATTEMPTS, retryDeadJob } from '@/modules/outbox';
import { applyRefundWebhookEvent, dispatchRefundToGateway, refundOrder, retryFailedRefund } from './refunds';
import { settlePayment } from './settle';
import { holdAndCreatePayment, makeSucceededEvent } from './settle-test-fixtures';
import { createSimulatorGateway, type SimulatorGatewayOptions } from './simulator';

let db: Db;
let fx: BookingPgFixture;
let admin: Viewer;

const makeSim = (overrides: Partial<SimulatorGatewayOptions> = {}) =>
  createSimulatorGateway({ secret: 's'.repeat(40), siteUrl: 'http://127.0.0.1', ...overrides });

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedBookingFixture(db, 4);
  const [adminRow] = await db.insert(users).values({
    id: 'admin-recon',
    name: 'Admin Recon',
    email: 'admin-recon@example.com',
    emailVerified: true,
    role: 'admin',
  }).returning();
  admin = {
    id: adminRow!.id,
    name: adminRow!.name,
    email: adminRow!.email,
    emailVerified: true,
    role: 'admin',
    locale: 'en',
  };
});

async function seedRefundRow(ref = 'rec_pay_1') {
  const held = await holdAndCreatePayment(db, fx, { userIndex: 0, seatIds: [fx.finishSeats[0]!], gatewayRef: ref });
  await settlePayment(db, makeSucceededEvent({ eventId: `evt_${ref}`, gatewayRef: ref, amountMinor: held.payment.amountMinor }));
  const res = await refundOrder(db, admin, { orderId: held.order.orderId, note: 'reconcile test' });
  if (!res.ok || !res.value.refundId) throw new Error('refundOrder failed');
  const [row] = await db.select().from(refunds).where(eq(refunds.id, res.value.refundId));
  return { refundRow: row!, payment: held.payment };
}

describe('M-3 refund reconciliation and late webhooks', () => {
  it('failed -> succeeded on same ref updates status, clears failureConfirmed, and closes open outbox', async () => {
    const { refundRow } = await seedRefundRow('m3_1');
    const gw = makeSim({ onRefund: async () => ({ ref: 're_same_1', status: 'failed' }) });
    expect(await dispatchRefundToGateway(db, { simulator: gw }, { refundId: refundRow.id })).toBe('failed');

    const outcome = await applyRefundWebhookEvent(db, {
      gateway: 'simulator', eventId: 'm3_late_ok_1', gatewayRef: 're_same_1', status: 'succeeded',
    });
    expect(outcome).toBe('UPDATED');
    const [after] = await db.select().from(refunds).where(eq(refunds.id, refundRow.id));
    expect(after).toMatchObject({ status: 'succeeded', failureConfirmed: false, gatewayRef: 're_same_1' });
    const openJobs = await db.select().from(outbox).where(eq(outbox.kind, 'send_refund'));
    expect(openJobs.every((j) => j.doneAt !== null)).toBe(true);
  });

  it('blocks retry rotation when gateway reports refund succeeded or sent', async () => {
    const { refundRow } = await seedRefundRow('m3_2');
    await db.update(refunds).set({ status: 'failed', failureConfirmed: true, gatewayRef: 're_remote_ok' }).where(eq(refunds.id, refundRow.id));
    let calledRefund = false;
    const gwOk = makeSim({
      onGetRefund: async (ref) => (ref === 're_remote_ok' ? { ref, status: 'succeeded' } : null),
      onRefund: async () => { calledRefund = true; return { ref: 're_dup', status: 'succeeded' }; },
    });

    const retryOk = await retryFailedRefund(db, admin, refundRow.id, { simulator: gwOk });
    expect(retryOk.ok).toBe(false);
    expect(calledRefund).toBe(false);
    const [afterOk] = await db.select().from(refunds).where(eq(refunds.id, refundRow.id));
    expect(afterOk).toMatchObject({ status: 'succeeded', keyVersion: 1, failureConfirmed: false, gatewayRef: 're_remote_ok' });

    const { refundRow: r2 } = await seedRefundRow('m3_2b');
    await db.update(refunds).set({ status: 'failed', failureConfirmed: true, gatewayRef: 're_remote_sent' }).where(eq(refunds.id, r2.id));
    await db.update(outbox).set({ attempts: OUTBOX_MAX_ATTEMPTS }).where(eq(outbox.dedupeKey, `send_refund:${r2.id}:1`));
    const [deadJob] = await db.select().from(outbox).where(eq(outbox.dedupeKey, `send_refund:${r2.id}:1`));
    const gwSent = makeSim({
      onGetRefund: async (ref) => (ref === 're_remote_sent' ? { ref, status: 'sent' } : null),
    });
    expect(await retryDeadJob(db, admin, deadJob!.id, { simulator: gwSent })).toEqual({ ok: false, error: 'REFUND_STILL_PENDING' });
    const [afterSent] = await db.select().from(refunds).where(eq(refunds.id, r2.id));
    expect(afterSent).toMatchObject({ status: 'sent', keyVersion: 1, failureConfirmed: false, gatewayRef: 're_remote_sent' });
  });

  it('reconciles retry -> old succeeded when current retry has not succeeded yet', async () => {
    const { refundRow } = await seedRefundRow('m3_3');
    await db.update(refunds).set({ status: 'failed', failureConfirmed: true, gatewayRef: 're_old_1' }).where(eq(refunds.id, refundRow.id));
    const gw = makeSim({
      onGetRefund: async (ref) => ({ ref, status: 'failed' }),
      onRefund: async () => ({ ref: 're_new_2', status: 'sent' }),
    });
    const retried = await retryFailedRefund(db, admin, refundRow.id, { simulator: gw });
    expect(retried.ok).toBe(true);
    if (!retried.ok) return;
    await dispatchRefundToGateway(db, { simulator: gw }, { refundId: refundRow.id, attempt: retried.value.attempt });

    const outcome = await applyRefundWebhookEvent(db, {
      gateway: 'simulator', eventId: 'm3_old_ok', gatewayRef: 're_old_1', status: 'succeeded',
    });
    expect(outcome).toBe('UPDATED');
    const [after] = await db.select().from(refunds).where(eq(refunds.id, refundRow.id));
    expect(after?.status).toBe('succeeded');
    expect(after?.gatewayRef).toBe('re_old_1');
    expect(after?.previousGatewayRefs).toContain('re_new_2');
  });
});

describe('a failed refund that was sent but whose reference was never stored', () => {
  it.each(['retryFailedRefund', 'retryDeadJob'] as const)('%s keeps the reference, so a late webhook is recognised', async (retry) => {
    const { refundRow } = await seedRefundRow('ghost_1');
    await db.update(refunds).set({ status: 'failed', gatewayRef: null }).where(eq(refunds.id, refundRow.id));
    const gateway = makeSim({ onFindRefundByKey: async () => ({ ref: 're_ghost', status: 'failed' }) });
    if (retry === 'retryFailedRefund') {
      expect((await retryFailedRefund(db, admin, refundRow.id, { simulator: gateway })).ok).toBe(true);
    } else {
      const [job] = await db.update(outbox).set({ attempts: OUTBOX_MAX_ATTEMPTS })
        .where(eq(outbox.dedupeKey, `send_refund:${refundRow.id}:1`)).returning();
      expect((await retryDeadJob(db, admin, job!.id, { simulator: gateway })).ok).toBe(true);
    }
    const [after] = await db.select().from(refunds).where(eq(refunds.id, refundRow.id));
    expect(after).toMatchObject({ status: 'queued', keyVersion: 2, gatewayRef: null, previousGatewayRefs: ['re_ghost'] });
    expect(await applyRefundWebhookEvent(db, {
      gateway: 'simulator', eventId: 'late_ghost', gatewayRef: 're_ghost', status: 'failed', reason: 'late',
    })).toBe('DUPLICATE');
  });
});

describe('M-3 duplicate disbursement and lookup guard', () => {
  it('flags DUPLICATE_DISBURSEMENT when old succeeded arrives after new already succeeded', async () => {
    const { refundRow, payment } = await seedRefundRow('m3_4');
    await db.update(refunds).set({ status: 'failed', failureConfirmed: true, gatewayRef: 're_dup_old' }).where(eq(refunds.id, refundRow.id));
    const gw = makeSim({
      onGetRefund: async (ref) => ({ ref, status: 'failed' }),
      onRefund: async () => ({ ref: 're_dup_new', status: 'succeeded' }),
    });
    const retried = await retryFailedRefund(db, admin, refundRow.id, { simulator: gw });
    expect(retried.ok).toBe(true);
    if (!retried.ok) return;
    await dispatchRefundToGateway(db, { simulator: gw }, { refundId: refundRow.id, attempt: retried.value.attempt });

    const outcome = await applyRefundWebhookEvent(db, {
      gateway: 'simulator', eventId: 'm3_dup_old_ok', gatewayRef: 're_dup_old', status: 'succeeded',
    });
    expect(outcome).toBe('DUPLICATE_DISBURSEMENT');
    const [after] = await db.select().from(refunds).where(eq(refunds.id, refundRow.id));
    expect(after?.note).toContain('[RECONCILIATION_ALERT: duplicate succeeded gateway refund re_dup_old]');
    const allRefs = await db.select().from(refunds).where(eq(refunds.paymentId, payment.id));
    const [payRow] = await db.select().from(payments).where(eq(payments.id, payment.id));
    expect(allRefs.reduce((s, r) => s + r.amountMinor, 0)).toBeLessThanOrEqual(payRow!.amountMinor);
  });

  it('refuses blind key rotation if gateway has neither getRefund nor findRefundByKey', async () => {
    const { refundRow } = await seedRefundRow('m3_5');
    await db.update(refunds).set({ status: 'failed', failureConfirmed: true, gatewayRef: 're_blind' }).where(eq(refunds.id, refundRow.id));
    const base = makeSim();
    const blindGw = { ...base, getRefund: undefined, findRefundByKey: undefined };
    const res = await retryFailedRefund(db, admin, refundRow.id, { simulator: blindGw });
    expect(res).toEqual({ ok: false, error: 'LOOKUP_UNAVAILABLE' });
    const [after] = await db.select().from(refunds).where(eq(refunds.id, refundRow.id));
    expect(after).toMatchObject({ status: 'failed', keyVersion: 1, gatewayRef: 're_blind' });
  });

  it('archives res.ref and alerts when late old-ref succeeded commits while dispatchRefundToGateway is in flight', async () => {
    const { refundRow } = await seedRefundRow('m3_inflight');
    await db.update(refunds).set({
      status: 'queued', attempt: 2, gatewayRef: null, previousGatewayRefs: ['re_inf_old'],
    }).where(eq(refunds.id, refundRow.id));
    const gw = makeSim({
      onRefund: async () => {
        await applyRefundWebhookEvent(db, {
          gateway: 'simulator', eventId: 'm3_inf_old_ok', gatewayRef: 're_inf_old', status: 'succeeded',
        });
        return { ref: 're_inf_new', status: 'succeeded' };
      },
    });
    await dispatchRefundToGateway(db, { simulator: gw }, { refundId: refundRow.id, attempt: 2 });
    const [after] = await db.select().from(refunds).where(eq(refunds.id, refundRow.id));
    expect(after?.status).toBe('succeeded');
    expect(after?.gatewayRef).toBe('re_inf_old');
    expect(after?.previousGatewayRefs).toContain('re_inf_new');
    expect(after?.note).toContain('[RECONCILIATION_ALERT: duplicate succeeded gateway refund re_inf_new]');
  });
});
