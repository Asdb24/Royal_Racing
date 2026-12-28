import { describe, expect, it } from 'vitest';
import {
  parseInvoice,
  parseInvoiceSnapshot,
  safeParseInvoice,
  safeParseInvoiceSnapshot,
  type Invoice,
  type InvoiceSnapshot,
} from './snapshot';

function buildSampleLines(): InvoiceSnapshot['lines'] {
  return [
    {
      kind: 'ticket',
      raceName: { en: 'Tokyo Yushun', ja: '東京優駿', vi: 'Tokyo Yushun' },
      venueName: { en: 'Tokyo Racecourse', ja: '東京競馬場', vi: 'Trường đua Tokyo' },
      standName: { en: 'Main Grandstand', ja: 'メインスタンド', vi: 'Khán đài Chính' },
      raceDate: '2027-05-30',
      seatLabels: ['C07', 'C08'],
      unitMinor: 8000,
      quantity: 2,
      totalMinor: 16000,
    },
    {
      kind: 'add_on',
      addOnKind: 'parking',
      name: { en: 'Parking Pass', ja: '駐車券', vi: 'Vé đỗ xe' },
      venueName: { en: 'Tokyo Racecourse', ja: '東京競馬場', vi: 'Trường đua Tokyo' },
      raceDate: '2027-05-30',
      unitMinor: 2000,
      quantity: 1,
      totalMinor: 2000,
    },
  ];
}

function buildSampleSnapshot(): InvoiceSnapshot {
  return {
    orderCode: 'RR-8F3K2Q',
    seller: {
      name: { en: 'Royal Racing (demo)', ja: 'Royal Racing（デモ）', vi: 'Royal Racing (demo)' },
      address: { en: '123 Demo Track Way, Example City', ja: '東京都架空区デモ町1-2-3', vi: '123 Đường Demo, Quận Ví Dụ' },
      supportEmail: 'support@example.com',
    },
    buyer: { name: 'Alex Example', email: 'alex@example.com' },
    lines: buildSampleLines(),
    totals: { netMinor: 16364, taxMinor: 1636, taxRateBps: 1000, totalMinor: 18000, currency: 'JPY' },
    payment: {
      gateway: 'simulator',
      methodLabel: { en: 'Test card', ja: 'テストカード', vi: 'Thẻ thử' },
      cardBrand: 'Visa',
      cardLast4: '4242',
      transactionRef: 'pi_demo_7Hq2',
      paidAt: '2026-12-28T07:32:00.000Z',
      status: 'paid',
    },
    refundPolicy: { fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 },
  };
}

function buildAdjustmentInvoice(): Invoice {
  const base = buildSampleSnapshot();
  const ticketLine = base.lines[0];
  if (!ticketLine || ticketLine.kind !== 'ticket') {
    throw new Error('Expected ticket line fixture');
  }
  return {
    number: 'RR-2026-000125',
    kind: 'adjustment',
    originalNumber: 'RR-2026-000124',
    issuedAt: new Date('2026-12-29T09:00:00.000Z'),
    snapshot: {
      ...base,
      originalInvoiceNumber: 'RR-2026-000124',
      adjustmentReason: {
        en: 'Partial ticket cancellation (50%)',
        ja: 'チケットの一部キャンセル（50%返金）',
        vi: 'Huỷ một phần vé (hoàn 50%)',
      },
      lines: [{ ...ticketLine, seatLabels: ['C08'], unitMinor: -4000, quantity: 1, totalMinor: -4000 }],
      totals: { netMinor: -3637, taxMinor: -363, taxRateBps: 1000, totalMinor: -4000, currency: 'JPY' },
      payment: { ...base.payment, status: 'partially_refunded' },
    },
  };
}

describe('InvoiceSnapshot valid round-trips', () => {
  it('round-trips a valid invoice snapshot through JSONB serialization', () => {
    const raw = JSON.parse(JSON.stringify(buildSampleSnapshot())) as unknown;
    const parsed = parseInvoiceSnapshot(raw);
    expect(parsed.totals.totalMinor).toBe(18000);
    expect(parsed.lines).toHaveLength(2);
  });

  it('accepts valid full invoice and negative adjustment invoice', () => {
    const invoice: Invoice = {
      number: 'RR-2026-000124',
      kind: 'invoice',
      issuedAt: new Date('2026-12-28T07:32:00.000Z'),
      snapshot: buildSampleSnapshot(),
    };
    expect(parseInvoice(invoice).number).toBe('RR-2026-000124');
    expect(parseInvoice(buildAdjustmentInvoice()).kind).toBe('adjustment');
  });

  it('accepts emoji, Arabic, 200-char, and script-like buyer billing strings', () => {
    for (const companyName of ['株式会社🐎', 'شركة', 'x'.repeat(200), '<script>']) {
      const snap = buildSampleSnapshot();
      snap.buyer.billing = { companyName };
      expect(safeParseInvoiceSnapshot(snap).success).toBe(true);
    }
  });
});

describe('InvoiceSnapshot localization and format checks', () => {
  it('rejects localized text missing en, ja, or vi', () => {
    const missingVi = buildSampleSnapshot();
    const raw = JSON.parse(JSON.stringify(missingVi)) as {
      seller: { name: Record<string, string> };
    };
    delete raw.seller.name.vi;
    expect(safeParseInvoiceSnapshot(raw).success).toBe(false);

    const missingJa = JSON.parse(JSON.stringify(buildSampleSnapshot())) as {
      lines: Array<{ raceName: Record<string, string> }>;
    };
    delete missingJa.lines[0]!.raceName.ja;
    expect(safeParseInvoiceSnapshot(missingJa).success).toBe(false);
  });

  it('rejects invalid cardLast4, calendar date, and invoice number', () => {
    const badCard = buildSampleSnapshot();
    badCard.payment.cardLast4 = '424a';
    expect(safeParseInvoiceSnapshot(badCard).success).toBe(false);

    const badDate = buildSampleSnapshot();
    badDate.lines[0]!.raceDate = '2027-02-30';
    expect(safeParseInvoiceSnapshot(badDate).success).toBe(false);

    const badNumber: Invoice = {
      number: 'RR-2026-124',
      kind: 'invoice',
      issuedAt: new Date('2026-12-28T07:32:00.000Z'),
      snapshot: buildSampleSnapshot(),
    };
    expect(safeParseInvoice(badNumber).success).toBe(false);
  });
});

describe('InvoiceSnapshot math and adjustment invariants', () => {
  it('rejects mismatched line math, line sum, and tax split', () => {
    const badLine = buildSampleSnapshot();
    badLine.lines[0]!.totalMinor = 15999;
    expect(safeParseInvoiceSnapshot(badLine).success).toBe(false);

    const badSum = buildSampleSnapshot();
    badSum.totals.totalMinor = 19000;
    badSum.totals.netMinor = 17364;
    expect(safeParseInvoiceSnapshot(badSum).success).toBe(false);

    const badTax = buildSampleSnapshot();
    badTax.totals.taxMinor = 1635;
    expect(safeParseInvoiceSnapshot(badTax).success).toBe(false);
  });

  it('enforces sign and originalNumber rules for invoices and adjustments', () => {
    const adjMissingOrig = buildAdjustmentInvoice();
    adjMissingOrig.originalNumber = null;
    delete adjMissingOrig.snapshot.originalInvoiceNumber;
    expect(safeParseInvoice(adjMissingOrig).success).toBe(false);

    const adjPositive = buildAdjustmentInvoice();
    adjPositive.snapshot.lines[0]!.unitMinor = 4000;
    adjPositive.snapshot.lines[0]!.totalMinor = 4000;
    adjPositive.snapshot.totals = {
      netMinor: 3637,
      taxMinor: 363,
      taxRateBps: 1000,
      totalMinor: 4000,
      currency: 'JPY',
    };
    expect(safeParseInvoice(adjPositive).success).toBe(false);

    const adjMismatch = buildAdjustmentInvoice();
    adjMismatch.originalNumber = 'RR-2026-000100';
    expect(safeParseInvoice(adjMismatch).success).toBe(false);

    const invWithOrig: Invoice = {
      number: 'RR-2026-000124',
      kind: 'invoice',
      originalNumber: 'RR-2026-000123',
      issuedAt: new Date('2026-12-28T07:32:00.000Z'),
      snapshot: buildSampleSnapshot(),
    };
    expect(safeParseInvoice(invWithOrig).success).toBe(false);
  });
});

describe('InvoiceSnapshot strict tax sign, paidAt, and seatLabels', () => {
  it('rejects negative taxMinor on invoices', () => {
    const negTaxInv: Invoice = {
      number: 'RR-2026-000124',
      kind: 'invoice',
      issuedAt: new Date('2026-12-28T07:32:00.000Z'),
      snapshot: { ...buildSampleSnapshot(), totals: { netMinor: 18500, taxMinor: -500, taxRateBps: 1000, totalMinor: 18000, currency: 'JPY' } },
    };
    expect(safeParseInvoice(negTaxInv).success).toBe(false);
  });

  it('rejects loose paidAt timestamps and mismatched seatLabels count', () => {
    for (const badPaidAt of ['2026', '2027-02-30T00:00:00Z', '2026-12-28 07:32:00']) {
      const snap = buildSampleSnapshot();
      snap.payment.paidAt = badPaidAt;
      expect(safeParseInvoiceSnapshot(snap).success).toBe(false);
    }
    const badSeats = buildSampleSnapshot();
    const line = badSeats.lines[0];
    if (!line || line.kind !== 'ticket') throw new Error('Expected ticket line');
    line.seatLabels = ['C07', 'C08', 'C09'];
    expect(safeParseInvoiceSnapshot(badSeats).success).toBe(false);
  });

  it('rejects self-referencing adjustments and adjustmentReason on standard invoices', () => {
    const selfAdj = buildAdjustmentInvoice();
    selfAdj.originalNumber = selfAdj.number;
    selfAdj.snapshot.originalInvoiceNumber = selfAdj.number;
    expect(safeParseInvoice(selfAdj).success).toBe(false);

    const reasonOnInv: Invoice = {
      number: 'RR-2026-000124',
      kind: 'invoice',
      issuedAt: new Date('2026-12-28T07:32:00.000Z'),
      snapshot: {
        ...buildSampleSnapshot(),
        adjustmentReason: { en: 'Oops', ja: 'テスト', vi: 'Lỗi' },
      },
    };
    expect(safeParseInvoice(reasonOnInv).success).toBe(false);
  });
});
