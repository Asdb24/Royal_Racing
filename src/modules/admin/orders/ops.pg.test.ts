import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { queryRows, type Db } from '@/db/client';
import {
  addOns,
  auditLogs,
  invoices,
  orders,
  outbox,
  payments,
  raceDayAddOns,
  raceDays,
  refunds,
  tickets,
  users,
} from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { dbNow, seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import type { Viewer } from '@/modules/identity';
import { renderInvoicePdf } from '@/modules/invoicing';
import { OUTBOX_MAX_ATTEMPTS } from '@/modules/outbox';
import { createSimulatorGateway, getOrderView, settlePayment } from '@/modules/payments';
import { holdAndCreatePayment, makeSucceededEvent, resetPhase4State } from '@/modules/payments/settle-test-fixtures';
import { adminCancelRaceDay, previewCancelRaceDay } from './cancel-race-day';
import { getAdminOrderDetail } from './detail';
import { adminRetryDeadJob, adminRetryFailedRefund, getAdminRecoveryData } from './recovery';
import { adminRefundOrder } from './refund';

let pgDb: PgTestDb;
let db: Db;
let fx: BookingPgFixture;
let admin: Viewer;
let customer: Viewer;

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

let beforeAuditId = 0;

beforeEach(async () => {
  await resetPhase4State(db);
  const maxAuditRows = await queryRows<{ max_id: number }>(
    db,
    sql`SELECT COALESCE(max(id), 0)::int AS max_id FROM audit_logs`,
  );
  beforeAuditId = Number(maxAuditRows[0]?.max_id ?? 0);
  fx = await seedBookingFixture(db, 5);
  const now = await dbNow(db);
  await db
    .update(raceDays)
    .set({ firstRaceAt: new Date(now.getTime() + 10 * 86_400_000), gateOpen: true })
    .where(eq(raceDays.id, fx.raceDayId));
  await db
    .insert(users)
    .values({ id: 'u-admin-ops', name: 'Ops Admin', email: 'ops-admin@example.com', emailVerified: true, role: 'admin', locale: 'en' })
    .onConflictDoNothing();
  admin = { id: 'u-admin-ops', name: 'Ops Admin', email: 'ops-admin@example.com', emailVerified: true, role: 'admin', locale: 'en' };
  customer = { id: fx.userIds[0]!, name: 'Buyer', email: 'buyer@example.com', emailVerified: true, role: 'customer', locale: 'en' };
});

afterAll(async () => {
  await pgDb.drop();
});

const gateways = {
  simulator: createSimulatorGateway({ secret: 's'.repeat(32), siteUrl: 'http://127.0.0.1:3100' }),
};

async function createPaidOrder(seatIdx: number, gatewayRef: string) {
  const held = await holdAndCreatePayment(db, fx, { userIndex: seatIdx, seatIds: [fx.finishSeats[seatIdx]!], gatewayRef });
  const outcome = await settlePayment(db, makeSucceededEvent({ eventId: `ev_${gatewayRef}`, gatewayRef, amountMinor: held.order.totalMinor }));
  expect(outcome).toBe('PAID');
  const [ord] = await db.select().from(orders).where(eq(orders.id, held.order.orderId));
  return ord!;
}

async function assertNoteHiddenFromCustomerOutputs(ord: { id: number; userId: string | null; code: string }, secretNote: string) {
  const view = await getOrderView(db, { userId: ord.userId!, code: ord.code });
  expect(JSON.stringify(view)).not.toContain(secretNote);
  const invRows = await db.select().from(invoices).where(eq(invoices.orderId, ord.id));
  expect(invRows.length).toBeGreaterThanOrEqual(2);
  for (const inv of invRows) {
    expect(JSON.stringify(inv.snapshot)).not.toContain(secretNote);
    const pdfBytes = await renderInvoicePdf(
      { number: inv.number, kind: inv.kind, issuedAt: inv.issuedAt, snapshot: inv.snapshot },
      'en',
      { verifyBaseUrl: 'https://royal-racing.example', verifySecret: 's'.repeat(32) },
    );
    expect(Buffer.from(pdfBytes).toString('latin1')).not.toContain(secretNote);
  }
  for (const m of await db.select().from(outbox)) {
    if (m.kind === 'order_paid_mail' || m.kind === 'ticket_cancelled_mail') {
      expect(JSON.stringify(m.payload)).not.toContain(secretNote);
    }
  }
}

describe('adminRefundOrder', () => {
  it('refunds via SAVEPOINT, audits note, enforces AMOUNT_CHANGED and idempotency', async () => {
    const ord = await createPaidOrder(0, 'adm_ref_1');
    const detailRes = await getAdminOrderDetail(db, admin, ord.code);
    if (!detailRes.ok || !detailRes.value) throw new Error('expected detail');
    const expected = detailRes.value.refundPreview.amountMinor;

    expect(await adminRefundOrder(db, customer, { orderId: ord.id, expectedAmountMinor: expected, note: 'x' })).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(await adminRefundOrder(db, admin, { orderId: ord.id, expectedAmountMinor: expected, note: '   ' })).toEqual({ ok: false, error: 'NOTE_REQUIRED' });
    expect(await adminRefundOrder(db, admin, { orderId: ord.id, expectedAmountMinor: expected + 100, note: 'nope' })).toEqual({
      ok: false,
      error: { code: 'AMOUNT_CHANGED', latestAmountMinor: expected },
    });
    expect(await db.select().from(refunds)).toHaveLength(0);

    const secretNote = 'INTERNAL_DISPUTE_REASON_XY77';
    const res = await adminRefundOrder(db, admin, { orderId: ord.id, expectedAmountMinor: expected, note: secretNote });
    expect(res.ok && res.value.refundMinor === expected && !res.value.alreadyRefunded).toBe(true);
    expect(await adminRefundOrder(db, admin, { orderId: ord.id, expectedAmountMinor: expected, note: 'dup' })).toEqual({ ok: false, error: 'ALREADY_REFUNDED' });

    const logs = await db.select().from(auditLogs).where(sql`${auditLogs.action} = 'order.refund' AND ${auditLogs.entityId} = ${String(ord.id)}`);
    expect(logs).toHaveLength(1);
    expect((logs[0]!.after as Record<string, unknown>).note).toBe(secretNote);
    await assertNoteHiddenFromCustomerOutputs(ord, secretNote);

    const after = await getAdminOrderDetail(db, admin, ord.code);
    expect(after.ok && after.value?.refunds[0]?.note?.includes(secretNote)).toBe(true);
    expect(after.ok && after.value?.refundPreview.alreadyRefunded).toBe(true);
  });
});

describe('adminCancelRaceDay', () => {
  it('previews totals by currency, rejects mismatch, closes gate, audits start/complete, and resumes cleanly', async () => {
    const [ao] = await db.insert(addOns).values({ kind: 'parking', nameEn: 'Parking', nameJa: '駐車券', nameVi: 'Gửi xe' }).returning();
    await db.insert(raceDayAddOns).values({ raceDayId: fx.raceDayId, addOnId: ao!.id, priceMinor: 2000, currency: 'JPY', capacity: 5 });
    const ord1 = await createPaidOrder(0, 'crd_adm_1');
    const ord2 = await createPaidOrder(1, 'crd_adm_2');
    await holdAndCreatePayment(db, fx, { userIndex: 2, seatIds: [fx.finishSeats[2]!], gatewayRef: 'crd_adm_pend' });

    const previewRes = await previewCancelRaceDay(db, admin, fx.raceDayId);
    if (!previewRes.ok || !previewRes.value) throw new Error('expected preview');
    expect(previewRes.value.totalsByCurrency).toEqual([{ currency: 'JPY', orderCount: 2, ticketCount: 2, amountMinor: ord1.totalMinor + ord2.totalMinor }]);
    expect(await adminCancelRaceDay(db, admin, { raceDayId: fx.raceDayId, confirmVenueName: 'Wrong Venue', note: 'Typhoon' })).toEqual({ ok: false, error: 'CONFIRMATION_MISMATCH' });

    const cancelled = await adminCancelRaceDay(db, admin, { raceDayId: fx.raceDayId, confirmVenueName: previewRes.value.venue.nameEn, note: 'Typhoon' });
    expect(cancelled.ok && cancelled.value.expiredOrders === 1 && cancelled.value.refundedOrders === 2 && cancelled.value.remainingPendingOrders === 0 && cancelled.value.remainingPaidOrders === 0).toBe(true);
    const [dayRow] = await db.select().from(raceDays).where(eq(raceDays.id, fx.raceDayId));
    expect(dayRow?.status).toBe('cancelled');
    expect(dayRow?.gateOpen).toBe(false);

    const resumed = await adminCancelRaceDay(db, admin, { raceDayId: fx.raceDayId, confirmVenueName: previewRes.value.venue.nameEn, note: 'Verify' });
    expect(resumed).toEqual({
      ok: true,
      value: {
        raceDayId: fx.raceDayId,
        expiredOrders: 0,
        refundedOrders: 0,
        refundedMinor: 0,
        remainingPendingOrders: 0,
        remainingPaidOrders: 0,
      },
    });
    const cancelLogs = await db.select().from(auditLogs).where(sql`${auditLogs.entity} = 'race_day' AND ${auditLogs.entityId} = ${String(fx.raceDayId)}`);
    expect(cancelLogs.filter((l) => l.action === 'race_day.cancel_start')).toHaveLength(2);
    expect(cancelLogs.filter((l) => l.action === 'race_day.cancel_complete')).toHaveLength(2);
    expect((await db.select().from(tickets)).every((t) => t.status === 'cancelled')).toBe(true);
  });
});

async function assertIncompleteCancelAudit(raceDayId: number, minAuditId: number) {
  const firstLogs = await db
    .select()
    .from(auditLogs)
    .where(sql`${auditLogs.id} > ${minAuditId} AND ${auditLogs.entity} = 'race_day' AND ${auditLogs.entityId} = ${String(raceDayId)}`);
  expect(firstLogs.filter((l) => l.action === 'race_day.cancel_complete')).toHaveLength(0);
  const incompleteLog = firstLogs.find((l) => l.action === 'race_day.cancel_incomplete');
  expect(incompleteLog).toBeDefined();
  expect(incompleteLog?.after).toMatchObject({
    expiredOrders: 1,
    refundedOrders: 1,
    remainingPendingOrders: 0,
    remainingPaidOrders: 1,
    actorRevokedDuringRun: true,
  });
}

describe('adminCancelRaceDay incomplete and mid-run revocation', () => {
  it('reports cancel_incomplete when one order fails, records revoked actor mid-run, and resumes without double refund', async () => {
    await db
      .insert(users)
      .values({ id: 'u-admin-backup', name: 'Backup Admin', email: 'backup-admin@example.com', emailVerified: true, role: 'admin', locale: 'en' })
      .onConflictDoNothing();
    await createPaidOrder(0, 'inc_adm_1');
    await createPaidOrder(1, 'inc_adm_2');
    await holdAndCreatePayment(db, fx, { userIndex: 2, seatIds: [fx.finishSeats[2]!], gatewayRef: 'inc_adm_pend' });

    const previewRes = await previewCancelRaceDay(db, admin, fx.raceDayId);
    if (!previewRes.ok || !previewRes.value) throw new Error('expected preview');

    const first = await adminCancelRaceDay(
      db,
      admin,
      { raceDayId: fx.raceDayId, confirmVenueName: previewRes.value.venue.nameEn, note: 'Heavy rain' },
      {
        onBeforeOrder: async (_orderId, phase, idx) => {
          if (phase === 'paid' && idx === 1) {
            await db.update(users).set({ role: 'customer' }).where(eq(users.id, admin.id));
          }
        },
        onOrderTx: async (_orderId, phase, idx) => {
          if (phase === 'paid' && idx === 1) {
            throw new Error('simulated single order failure');
          }
        },
      },
    );
    expect(first).toMatchObject({
      ok: true,
      value: { raceDayId: fx.raceDayId, expiredOrders: 1, refundedOrders: 1, remainingPendingOrders: 0, remainingPaidOrders: 1 },
    });
    expect(await db.select().from(refunds)).toHaveLength(1);
    await assertIncompleteCancelAudit(fx.raceDayId, beforeAuditId);

    await db.update(users).set({ role: 'admin' }).where(eq(users.id, admin.id));
    const second = await adminCancelRaceDay(db, admin, { raceDayId: fx.raceDayId, confirmVenueName: previewRes.value.venue.nameEn, note: 'Resume heavy rain' });
    expect(second).toMatchObject({
      ok: true,
      value: { raceDayId: fx.raceDayId, expiredOrders: 0, refundedOrders: 1, remainingPendingOrders: 0, remainingPaidOrders: 0 },
    });
    expect(await db.select().from(refunds)).toHaveLength(2);
    expect((await db.select().from(tickets)).every((t) => t.status === 'cancelled')).toBe(true);
    const allLogs = await db
      .select()
      .from(auditLogs)
      .where(sql`${auditLogs.id} > ${beforeAuditId} AND ${auditLogs.entity} = 'race_day' AND ${auditLogs.entityId} = ${String(fx.raceDayId)}`);
    expect(allLogs.filter((l) => l.action === 'race_day.cancel_complete')).toHaveLength(1);
  });
});

describe('recovery', () => {
  it('lists and retries failed refunds and dead outbox jobs with audit logs', async () => {
    const ord = await createPaidOrder(0, 'rec_ref_1');
    const [pay] = await db.select().from(payments).where(eq(payments.orderId, ord.id));
    const [failedRef] = await db.insert(refunds).values({
      paymentId: pay!.id, orderId: ord.id, amountMinor: 1000, reason: 'admin', note: 'Test fail',
      key: `rec_fail:${ord.id}`, status: 'failed', attempt: 1, failureConfirmed: true,
    }).returning();
    const [deadJob] = await db.insert(outbox).values({
      kind: 'order_paid_mail', payload: { orderId: ord.id }, dedupeKey: `dead_mail:${ord.id}`,
      attempts: OUTBOX_MAX_ATTEMPTS, lastError: 'SMTP timeout',
    }).returning();

    const data = await getAdminRecoveryData(db, admin);
    expect(data.ok && data.value.failedRefunds.some((r) => r.id === failedRef!.id)).toBe(true);
    expect(data.ok && data.value.deadJobs.some((j) => j.id === deadJob!.id)).toBe(true);
    expect(await adminRetryFailedRefund(db, admin, failedRef!.id, gateways)).toEqual({ ok: true, value: { refundId: failedRef!.id, attempt: 2 } });
    expect(await adminRetryDeadJob(db, admin, deadJob!.id, gateways)).toEqual({ ok: true, value: { id: deadJob!.id, kind: 'order_paid_mail' } });
    const logs = await db.select().from(auditLogs);
    expect(logs.some((l) => l.action === 'refund.retry' && l.entityId === String(failedRef!.id))).toBe(true);
    expect(logs.some((l) => l.action === 'outbox.retry' && l.entityId === String(deadJob!.id))).toBe(true);
  });

  it('records who found out that the gateway had already paid a refund, without sending it again', async () => {
    const ord = await createPaidOrder(0, 'rec_ref_paid');
    const [pay] = await db.select().from(payments).where(eq(payments.orderId, ord.id));
    const failed = { paymentId: pay!.id, orderId: ord.id, amountMinor: 1000, reason: 'admin' as const, status: 'failed' as const };
    const [byHand] = await db.insert(refunds).values({ ...failed, key: 'rec_paid:1', gatewayRef: 're_paid_1' }).returning();
    const [byJob] = await db.insert(refunds).values({ ...failed, key: 'rec_paid:2', gatewayRef: 're_paid_2' }).returning();
    const [deadJob] = await db.insert(outbox).values({
      kind: 'send_refund', payload: { refundId: byJob!.id, attempt: 1 }, dedupeKey: `send_refund:${byJob!.id}:1`,
      attempts: OUTBOX_MAX_ATTEMPTS, lastError: 'timeout',
    }).returning();
    let sent = 0;
    const paidGateways = {
      simulator: createSimulatorGateway({
        secret: 's'.repeat(32),
        siteUrl: 'http://127.0.0.1:3100',
        onGetRefund: async (ref) => ({ ref, status: 'succeeded' }),
        onRefund: async () => ({ ref: `re_again_${++sent}`, status: 'succeeded' }),
      }),
    };

    const alreadyPaid = { ok: false, error: 'REFUND_ALREADY_SUCCEEDED' };
    expect(await adminRetryFailedRefund(db, admin, byHand!.id, paidGateways)).toEqual(alreadyPaid);
    expect(await adminRetryDeadJob(db, admin, deadJob!.id, paidGateways)).toEqual(alreadyPaid);

    expect(sent).toBe(0);
    for (const row of await db.select().from(refunds)) {
      expect(row).toMatchObject({ status: 'succeeded', succeededAt: expect.any(Date) });
    }
    const logs = await db.select().from(auditLogs).where(eq(auditLogs.actorId, admin.id));
    expect(logs.filter((l) => l.id > beforeAuditId).map((l) => [l.action, l.after])).toEqual([
      ['refund.retry', { status: 'succeeded', attempt: 1 }],
      ['outbox.retry', { kind: 'send_refund', status: 'done' }],
    ]);
  });
});
