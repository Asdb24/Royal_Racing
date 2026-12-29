import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { invoices, orders, payments, refunds } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { holdSeats } from '@/modules/booking';
import { seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import { settlePayment } from '@/modules/payments';
import { makeSucceededEvent } from '@/modules/payments/settle-test-fixtures';
import { formatInvoiceNumber, issueAdjustment, type LocalizedText } from './index';

const REASON: LocalizedText = { en: 'Refund', ja: '返金', vi: 'Hoàn tiền' };

let db: Db;
let fx: BookingPgFixture;

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedBookingFixture(db, 5);
});

async function seedPaidOrder(seatCount: number, unitMinor: number, taxRateBps = 1000) {
  const { raceDayStands } = await import('@/db/schema');
  await db.update(raceDayStands).set({ priceMinor: unitMinor }).where(eq(raceDayStands.standId, fx.finishStandId));
  const seatIds = fx.finishSeats.slice(0, seatCount);
  const held = await holdSeats(db, { userId: fx.userIds[0]!, raceDayId: fx.raceDayId, seatIds, locale: 'ja' });
  if (!held.ok) throw new Error(`hold failed: ${held.error.code}`);
  await db.update(orders).set({ taxRateBps }).where(eq(orders.id, held.value.orderId));
  const [pay] = await db.insert(payments).values({
    orderId: held.value.orderId,
    gateway: 'simulator',
    gatewayRef: `tax_pay_${held.value.orderId}`,
    amountMinor: held.value.totalMinor,
    currency: held.value.currency,
    status: 'open',
  }).returning();
  const outcome = await settlePayment(db, makeSucceededEvent({
    eventId: `evt_tax_${held.value.orderId}`,
    gatewayRef: pay!.gatewayRef,
    amountMinor: held.value.totalMinor,
    currency: held.value.currency,
  }));
  if (outcome !== 'PAID') throw new Error(`expected PAID got ${outcome}`);
  const [orig] = await db.select().from(invoices).where(eq(invoices.orderId, held.value.orderId));
  return { orderId: held.value.orderId, paymentId: pay!.id, original: orig! };
}

async function createRefundAndAdjustment(input: {
  orderId: number;
  paymentId: number;
  amountMinor: number;
  key: string;
  paymentStatus: 'partially_refunded' | 'refunded';
}) {
  const [ref] = await db.insert(refunds).values({
    orderId: input.orderId,
    paymentId: input.paymentId,
    amountMinor: input.amountMinor,
    reason: 'customer',
    key: input.key,
    status: 'succeeded',
    succeededAt: new Date(),
  }).returning();
  return issueAdjustment(db, ref!.id, {
    reason: REASON,
    lines: [{
      kind: 'ticket',
      raceName: { en: 'Test Race', ja: 'テスト', vi: 'Đua' },
      venueName: { en: 'Tokyo', ja: '東京', vi: 'Tokyo' },
      standName: { en: 'Finish', ja: 'ゴール', vi: 'Đích' },
      raceDate: '2027-05-30',
      seatLabels: ['A1'],
      unitMinor: -input.amountMinor,
      quantity: 1,
      totalMinor: -input.amountMinor,
    }],
    amountMinor: input.amountMinor,
    paymentStatus: input.paymentStatus,
    issuedAt: new Date('2026-12-29T00:00:00.000Z'),
  });
}

describe('formatInvoiceNumber bounds', () => {
  it('allows 1..999999 and throws RangeError for <= 0 or > 999999', () => {
    expect(formatInvoiceNumber(2026, 1)).toBe('RR-2026-000001');
    expect(formatInvoiceNumber(2026, 999_999)).toBe('RR-2026-999999');
    expect(() => formatInvoiceNumber(2026, 0)).toThrow(RangeError);
    expect(() => formatInvoiceNumber(2026, -5)).toThrow(RangeError);
    expect(() => formatInvoiceNumber(2026, 1_000_000)).toThrow(RangeError);
  });
});

describe('cumulative adjustment tax reconciliation', () => {
  it('3x ¥1,000 @ 10% full refund credit notes sum taxMinor === -272 (=== -original.taxMinor)', async () => {
    const { orderId, paymentId, original } = await seedPaidOrder(3, 1000, 1000);
    expect(original.snapshot.totals.taxMinor).toBe(272);

    const a1 = await createRefundAndAdjustment({ orderId, paymentId, amountMinor: 1000, key: 't3_1', paymentStatus: 'partially_refunded' });
    const a2 = await createRefundAndAdjustment({ orderId, paymentId, amountMinor: 1000, key: 't3_2', paymentStatus: 'partially_refunded' });
    const a3 = await createRefundAndAdjustment({ orderId, paymentId, amountMinor: 1000, key: 't3_3', paymentStatus: 'refunded' });

    const taxSum = a1.snapshot.totals.taxMinor + a2.snapshot.totals.taxMinor + a3.snapshot.totals.taxMinor;
    const netSum = a1.snapshot.totals.netMinor + a2.snapshot.totals.netMinor + a3.snapshot.totals.netMinor;
    expect(taxSum).toBe(-272);
    expect(taxSum).toBe(-original.snapshot.totals.taxMinor);
    expect(netSum).toBe(-original.snapshot.totals.netMinor);
  });

  it('50% single-ticket cancel keeps proportional tax even when paymentStatus is refunded', async () => {
    const { orderId, paymentId, original } = await seedPaidOrder(1, 3000, 1000);
    expect(original.snapshot.totals.taxMinor).toBe(272);

    const adj = await createRefundAndAdjustment({ orderId, paymentId, amountMinor: 1500, key: 't50_1', paymentStatus: 'refunded' });
    expect(adj.snapshot.totals.taxMinor).toBe(-136);
    expect(adj.snapshot.totals.taxMinor).not.toBe(-original.snapshot.totals.taxMinor);
  });

  it('partial refund followed by admin remaining refund sums taxMinor === -original.taxMinor', async () => {
    const { orderId, paymentId, original } = await seedPaidOrder(3, 1000, 1000);
    const partial = await createRefundAndAdjustment({ orderId, paymentId, amountMinor: 1000, key: 'tp_1', paymentStatus: 'partially_refunded' });
    const rest = await createRefundAndAdjustment({ orderId, paymentId, amountMinor: 2000, key: 'tp_2', paymentStatus: 'refunded' });

    const taxSum = partial.snapshot.totals.taxMinor + rest.snapshot.totals.taxMinor;
    expect(taxSum).toBe(-original.snapshot.totals.taxMinor);
    expect(partial.snapshot.totals.netMinor + rest.snapshot.totals.netMinor).toBe(-original.snapshot.totals.netMinor);
  });
});
