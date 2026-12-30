import { describe, expect, it } from 'vitest';
import { isExactOrderCode } from './list';
import { parseRaceDayFilterInput } from './race-day-filter';
import { computeAdminRefundPreview } from './refund-preview';
import { buildOrderTimeline } from './timeline';

describe('isExactOrderCode', () => {
  it('matches canonical RR order codes case-insensitively', () => {
    expect(isExactOrderCode('RR23456789')).toBe(true);
    expect(isExactOrderCode('rrabcdefgh')).toBe(true);
    expect(isExactOrderCode('RR01IO2345')).toBe(false);
    expect(isExactOrderCode('alice@example.com')).toBe(false);
    expect(isExactOrderCode('RR2345')).toBe(false);
  });
});

describe('computeAdminRefundPreview', () => {
  it('includes valid tickets and active add-ons when no tickets are used', () => {
    const preview = computeAdminRefundPreview({
      orderStatus: 'paid',
      currency: 'USD',
      hasSettlingPayment: true,
      alreadyRefunded: false,
      tickets: [
        { status: 'valid', priceMinor: 5000 },
        { status: 'valid', priceMinor: 5000 },
        { status: 'cancelled', priceMinor: 5000 },
      ],
      addOns: [
        { cancelledAt: null, totalMinor: 2500 },
        { cancelledAt: new Date('2027-05-01T00:00:00Z'), totalMinor: 1000 },
      ],
    });
    expect(preview).toEqual({
      canRefund: true,
      alreadyRefunded: false,
      amountMinor: 12500,
      currency: 'USD',
      validTicketCount: 2,
      usedTicketCount: 0,
      activeAddOnCount: 1,
      includesAddOns: true,
    });
  });

  it('excludes add-ons when any ticket is already used', () => {
    const preview = computeAdminRefundPreview({
      orderStatus: 'paid',
      currency: 'JPY',
      hasSettlingPayment: true,
      alreadyRefunded: false,
      tickets: [{ status: 'used', priceMinor: 4000 }, { status: 'valid', priceMinor: 4000 }],
      addOns: [{ cancelledAt: null, totalMinor: 1500 }],
    });
    expect(preview.canRefund).toBe(true);
    expect(preview.includesAddOns).toBe(false);
    expect(preview.amountMinor).toBe(4000);
    expect(preview.usedTicketCount).toBe(1);
    expect(preview.validTicketCount).toBe(1);
  });
});

describe('computeAdminRefundPreview guards', () => {
  it('blocks refund when already refunded, missing payment, wrong status, or zero remaining', () => {
    const base = {
      orderStatus: 'paid' as const,
      currency: 'JPY' as const,
      hasSettlingPayment: true,
      alreadyRefunded: false,
      tickets: [{ status: 'valid' as const, priceMinor: 3000 }],
      addOns: [] as Array<{ cancelledAt: Date | null; totalMinor: number }>,
    };
    expect(computeAdminRefundPreview({ ...base, alreadyRefunded: true }).canRefund).toBe(false);
    expect(computeAdminRefundPreview({ ...base, hasSettlingPayment: false }).canRefund).toBe(false);
    expect(computeAdminRefundPreview({ ...base, orderStatus: 'pending', tickets: [] }).canRefund).toBe(false);
    expect(
      computeAdminRefundPreview({
        ...base,
        orderStatus: 'partially_refunded',
        tickets: [{ status: 'used', priceMinor: 3000 }],
        addOns: [{ cancelledAt: null, totalMinor: 1000 }],
      }).canRefund,
    ).toBe(false);
  });
});

function sampleTimelineInput() {
  const t0 = new Date('2027-05-01T10:00:00Z');
  const t1 = new Date('2027-05-01T10:01:00Z');
  const t2 = new Date('2027-05-01T12:00:00Z');
  return {
    orderCode: 'RR23456789',
    orderCreatedAt: t0,
    currency: 'JPY' as const,
    totalMinor: 6000,
    payments: [
      { id: 1, gateway: 'simulator' as const, gatewayRef: 'pay_1', chargeRef: null, status: 'succeeded' as const, amountMinor: 6000, currency: 'JPY' as const, cardBrand: 'visa', cardLast4: '4242', paidAt: t1, createdAt: t0 },
    ],
    tickets: [
      { id: 1, code: 'T23456789ABC', status: 'cancelled' as const, holderId: 'u1', holderName: 'One', latestTransferStatus: null, standCode: 'finish' as const, standKind: 'reserved' as const, row: 'A', number: 1, priceMinor: 6000, usedAt: null, cancelledAt: t2, createdAt: t1, admittedGate: null, admittedAt: null, admittedStaffName: null },
    ],
    invoices: [
      { id: 1, number: 'RR-2027-000001', kind: 'invoice' as const, totalMinor: 6000, currency: 'JPY' as const, issuedAt: t1 },
      { id: 2, number: 'RR-2027-000002', kind: 'adjustment' as const, totalMinor: -6000, currency: 'JPY' as const, issuedAt: t2 },
    ],
    checkIns: [],
    refunds: [
      { id: 1, paymentId: 1, amountMinor: 6000, currency: 'JPY' as const, reason: 'admin' as const, status: 'succeeded' as const, note: 'secret internal note', key: 'admin_order:1', attempt: 1, gatewayRef: 're_1', createdAt: t2, succeededAt: new Date('2027-05-01T12:05:00Z'), lastFailedAt: null },
    ],
  };
}

describe('buildOrderTimeline', () => {
  it('sorts events chronologically and excludes internal admin note', () => {
    const timeline = buildOrderTimeline(sampleTimelineInput());
    expect(timeline.map((e) => e.kind)).toEqual([
      'order_held',
      'payment_started',
      'payment_succeeded',
      'tickets_issued',
      'invoice_issued',
      'ticket_cancelled',
      'refund_created',
      'adjustment_issued',
      'refund_succeeded',
    ]);
    expect(JSON.stringify(timeline)).not.toContain('secret internal note');
    const refundEvent = timeline.find((e) => e.kind === 'refund_created');
    expect(refundEvent?.status).toBe('succeeded');
    const succeededEvent = timeline.find((e) => e.kind === 'refund_succeeded');
    expect(succeededEvent?.at?.toISOString()).toBe('2027-05-01T12:05:00.000Z');
  });
});

describe('buildOrderTimeline payment and refund branches', () => {
  it('exposes structured gateway and gatewayRef on all payment timeline event branches', () => {
    const t0 = new Date('2027-05-01T10:00:00Z');
    const base = sampleTimelineInput();
    const timeline = buildOrderTimeline({
      ...base,
      payments: [
        { ...base.payments[0]!, id: 1, gateway: 'stripe', gatewayRef: 'pi_ok', status: 'succeeded', paidAt: t0 },
        { ...base.payments[0]!, id: 2, gateway: 'simulator', gatewayRef: 'sim_dec', status: 'declined', paidAt: null },
        { ...base.payments[0]!, id: 3, gateway: 'stripe', gatewayRef: 'pi_exp', status: 'expired', paidAt: null },
      ],
    });
    const started = timeline.filter((e) => e.kind === 'payment_started');
    expect(started.map((e) => ({ gateway: e.gateway, gatewayRef: e.gatewayRef }))).toEqual([
      { gateway: 'stripe', gatewayRef: 'pi_ok' },
      { gateway: 'simulator', gatewayRef: 'sim_dec' },
      { gateway: 'stripe', gatewayRef: 'pi_exp' },
    ]);
    expect(timeline.find((e) => e.kind === 'payment_succeeded')).toMatchObject({
      gateway: 'stripe',
      gatewayRef: 'pi_ok',
      detail: 'stripe (pi_ok)',
    });
    expect(timeline.find((e) => e.kind === 'payment_declined')).toMatchObject({
      gateway: 'simulator',
      gatewayRef: 'sim_dec',
      detail: 'simulator (sim_dec)',
    });
    expect(timeline.find((e) => e.kind === 'payment_expired')).toMatchObject({
      gateway: 'stripe',
      gatewayRef: 'pi_exp',
      detail: 'stripe (pi_exp)',
    });
  });
});

describe('buildOrderTimeline legacy refund rows', () => {
  it('emits refund_failed and refund_succeeded with null timestamps for legacy rows without guessing', () => {
    const t2 = new Date('2027-05-01T12:00:00Z');
    const base = sampleTimelineInput();
    const legacyOk = buildOrderTimeline({
      ...base,
      refunds: [
        { ...base.refunds[0]!, status: 'succeeded', createdAt: t2, succeededAt: null, lastFailedAt: null },
      ],
    });
    const okEvt = legacyOk.find((e) => e.kind === 'refund_succeeded');
    expect(okEvt).toBeDefined();
    expect(okEvt?.at).toBeNull();

    const failedAndRetried = buildOrderTimeline({
      ...base,
      refunds: [
        {
          ...base.refunds[0]!,
          status: 'succeeded',
          createdAt: t2,
          lastFailedAt: new Date('2027-05-01T12:02:00Z'),
          succeededAt: new Date('2027-05-01T12:10:00Z'),
        },
      ],
    });
    expect(failedAndRetried.filter((e) => e.kind === 'refund_failed')).toHaveLength(1);
    expect(failedAndRetried.find((e) => e.kind === 'refund_failed')?.at?.toISOString()).toBe('2027-05-01T12:02:00.000Z');
    expect(failedAndRetried.find((e) => e.kind === 'refund_succeeded')?.at?.toISOString()).toBe('2027-05-01T12:10:00.000Z');
  });
});

describe('parseRaceDayFilterInput', () => {
  it('parses numeric IDs, venue names, ISO/slash/EN/JA dates, and rejects invalid dates', () => {
    expect(parseRaceDayFilterInput('42')).toEqual({ kind: 'id', id: 42, raw: '42', tokens: [] });
    expect(parseRaceDayFilterInput('tokyo-2027-05-30')).toEqual({
      kind: 'search',
      raw: 'tokyo-2027-05-30',
      exactDate: '2027-05-30',
      yearMonth: undefined,
      tokens: ['tokyo'],
    });
    expect(parseRaceDayFilterInput('Tokyo 2027-05-30')).toEqual({
      kind: 'search',
      raw: 'Tokyo 2027-05-30',
      exactDate: '2027-05-30',
      yearMonth: undefined,
      tokens: ['Tokyo'],
    });
    expect(parseRaceDayFilterInput('東京 2027年5月30日')).toEqual({
      kind: 'search',
      raw: '東京 2027年5月30日',
      exactDate: '2027-05-30',
      yearMonth: undefined,
      tokens: ['東京'],
    });
    expect(parseRaceDayFilterInput('May 30, 2027')).toEqual({
      kind: 'search',
      raw: 'May 30, 2027',
      exactDate: '2027-05-30',
      yearMonth: undefined,
      tokens: [],
    });
    expect(parseRaceDayFilterInput('30/05/2027')).toEqual({
      kind: 'search',
      raw: '30/05/2027',
      exactDate: '2027-05-30',
      yearMonth: undefined,
      tokens: [],
    });
    expect(parseRaceDayFilterInput('2027-05')).toEqual({
      kind: 'search',
      raw: '2027-05',
      exactDate: undefined,
      yearMonth: '2027-05',
      tokens: [],
    });
    expect(parseRaceDayFilterInput('2027-99-99')).toEqual({
      kind: 'search',
      raw: '2027-99-99',
      exactDate: undefined,
      yearMonth: undefined,
      tokens: ['2027-99-99'],
    });
  });
});
