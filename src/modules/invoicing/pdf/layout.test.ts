import { describe, expect, it } from 'vitest';
import type { Invoice } from '../snapshot';
import {
  A4_PAGE,
  INVOICE_PALETTE,
  formatShortVerifyUrl,
  planInvoiceLayout,
  sanitizePdfText,
  wrapLines,
  type TextMeasurer,
} from './layout';

const monoMeasure: TextMeasurer = (text, fontSize) => text.length * fontSize * 0.55;

function sampleHasGlyph(cp: number): boolean {
  if (cp >= 0x0600 && cp <= 0x06ff) return false;
  if (cp >= 0x1f000) return false;
  return true;
}

function buildMultiLines(ticketCount = 6, addOnCount = 3): Invoice['snapshot']['lines'] {
  const ticketLines = Array.from({ length: ticketCount }, (_, i) => ({
    kind: 'ticket' as const,
    raceName: { en: `Championship Race Day ${i + 1}`, ja: `第${i + 1}回テスト特別競走`, vi: `Ngày đua vô địch số ${i + 1}` },
    venueName: { en: 'Tokyo Racecourse', ja: '東京競馬場', vi: 'Trường đua Tokyo' },
    standName: { en: 'Main Grandstand', ja: 'メインスタンド', vi: 'Khán đài Chính' },
    raceDate: '2027-05-30',
    seatLabels: [`A${i + 1}`],
    unitMinor: 10000,
    quantity: 1,
    totalMinor: 10000,
  }));
  const addOnLines = Array.from({ length: addOnCount }, (_, i) => ({
    kind: 'add_on' as const,
    addOnKind: (['parking', 'meal', 'shuttle'] as const)[i % 3]!,
    name: { en: `Service Package ${i + 1}`, ja: `付帯サービス ${i + 1}`, vi: `Dịch vụ kèm ${i + 1}` },
    venueName: { en: 'Tokyo Racecourse', ja: '東京競馬場', vi: 'Trường đua Tokyo' },
    raceDate: '2027-05-30',
    unitMinor: 2000,
    quantity: 1,
    totalMinor: 2000,
  }));
  return [...ticketLines, ...addOnLines];
}

function buildMultiLineInvoice(ticketCount = 6, addOnCount = 3): Invoice {
  const lines = buildMultiLines(ticketCount, addOnCount);
  const totalMinor = lines.reduce((sum, l) => sum + l.totalMinor, 0);
  const taxMinor = Math.floor((totalMinor * 1000) / 11000);
  return {
    number: 'RR-2026-000200',
    kind: 'invoice',
    issuedAt: new Date('2026-12-28T07:32:00.000Z'),
    snapshot: {
      orderCode: 'RR-LONG01',
      seller: {
        name: { en: 'Royal Racing (demo)', ja: 'Royal Racing（デモ）', vi: 'Royal Racing (demo)' },
        address: {
          en: 'Long Address '.repeat(18).trim(),
          ja: '東京都架空区長い住所'.repeat(12),
          vi: 'Địa chỉ rất dài để kiểm tra sang trang '.repeat(10).trim(),
        },
        supportEmail: 'support@example.com',
      },
      buyer: {
        name: 'Pat Example',
        email: 'pat@example.com',
        billing: { companyName: 'x'.repeat(200), address: 'Long Billing Road '.repeat(16).trim() },
      },
      lines,
      totals: { netMinor: totalMinor - taxMinor, taxMinor, taxRateBps: 1000, totalMinor, currency: 'JPY' },
      payment: {
        gateway: 'simulator',
        methodLabel: { en: 'Test card', ja: 'テストカード', vi: 'Thẻ thử' },
        cardBrand: 'Visa',
        cardLast4: '4242',
        transactionRef: 'pi_demo_long',
        paidAt: '2026-12-28T07:32:00.000Z',
        status: 'paid',
      },
      refundPolicy: { fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 },
    },
  };
}

describe('sanitizePdfText, wrapLines, and short verify URL', () => {
  it('replaces missing glyphs with □, normalizes NFC, and strips bidi/tabs', () => {
    expect(sanitizePdfText('株式会社🐎', sampleHasGlyph)).toBe('株式会社□');
    expect(sanitizePdfText('شركة', sampleHasGlyph)).toBe('□□□□');
    expect(sanitizePdfText('<script>', sampleHasGlyph)).toBe('<script>');
    expect(sanitizePdfText('Nguyễn Minh Anh', sampleHasGlyph)).toBe('Nguyễn Minh Anh');
    expect(sanitizePdfText('e\u0301', sampleHasGlyph)).toBe('é');
    expect(sanitizePdfText('A\u202EB\tC\u0085D', sampleHasGlyph)).toBe('AB C D');
    expect(sanitizePdfText('A\u0000B\r\nC', sampleHasGlyph)).toBe('AB C');
  });

  it('wraps 200-char unbroken strings and truncates verify URL within maxWidth', () => {
    const wrapped = wrapLines('x'.repeat(200), 120, (s) => monoMeasure(s, 10));
    expect(wrapped.length).toBeGreaterThan(1);
    expect(wrapped.join('')).toBe('x'.repeat(200));
    for (const line of wrapped) {
      expect(monoMeasure(line, 10)).toBeLessThanOrEqual(120);
    }
    const longUrl = 'https://royal-racing.example/vi/invoices/verify/RRV1.RR-2026-000124.abcdefghijklmnopqrstuvwxyz0123456789';
    const shortUrl = formatShortVerifyUrl(longUrl, 240, (s) => monoMeasure(s, 9));
    expect(shortUrl).not.toMatch(/^https?:\/\//);
    expect(shortUrl).toContain('...');
    expect(monoMeasure(shortUrl, 9)).toBeLessThanOrEqual(240);
  });
});

describe('planInvoiceLayout pagination and palette', () => {
  it('uses the roadmap one-ink palette and A4 dimensions', () => {
    expect(A4_PAGE.width).toBeCloseTo(595.28, 2);
    expect(A4_PAGE.height).toBeCloseTo(841.89, 2);
    expect(INVOICE_PALETTE.ink).toBe('#0D3323');
    expect(INVOICE_PALETTE.turf).toBe('#14553A');
    expect(INVOICE_PALETTE.finish).toBe('#9E1B1E');
  });

  it('pulls at least one row onto the summary page when invoice has 2+ lines', () => {
    const plan = planInvoiceLayout(
      buildMultiLineInvoice(6, 3),
      'vi',
      'https://royal-racing.example/vi/invoices/verify/token',
      monoMeasure,
      sampleHasGlyph,
    );
    expect(plan.pages.length).toBeGreaterThanOrEqual(2);
    expect(plan.pages.slice(0, -1).every((p) => p.summary === null)).toBe(true);
    const lastPage = plan.pages[plan.pages.length - 1]!;
    expect(lastPage.summary).not.toBeNull();
    expect(lastPage.rows.length).toBeGreaterThanOrEqual(1);
    expect(lastPage.summary!.totalValue).toBe('¥66.000');
    const maxY = A4_PAGE.height - A4_PAGE.margin - 28;
    expect(lastPage.summary!.bottomY).toBeLessThanOrEqual(maxY);
    expect(plan.pages.reduce((sum, p) => sum + p.rows.length, 0)).toBe(9);
  });

  it('pushes row 0 to page 2 when metadata fills page 1 and keeps summary after it for 1-line exception', () => {
    const hugeMeta = buildMultiLineInvoice(1, 0);
    hugeMeta.snapshot.buyer.billing = {
      companyName: 'C'.repeat(400),
      address: 'A'.repeat(600),
      taxId: 'T'.repeat(200),
    };
    const plan = planInvoiceLayout(hugeMeta, 'en', 'https://royal-racing.example/verify', monoMeasure, sampleHasGlyph);
    expect(plan.pages.length).toBeGreaterThanOrEqual(2);
    expect(plan.pages[0]!.rows).toHaveLength(0);
    expect(plan.pages[1]!.rows).toHaveLength(1);
  });
});

describe('planInvoiceLayout adjustment reason block', () => {
  it('separates adjustment reason block cleanly above metaStartY and below dividerY', () => {
    const base = buildMultiLineInvoice(1, 0);
    const regular = planInvoiceLayout(base, 'en', 'https://royal-racing.example/verify', monoMeasure, sampleHasGlyph);
    const line = base.snapshot.lines[0];
    if (!line || line.kind !== 'ticket') throw new Error('Expected ticket line');
    const adj: Invoice = {
      ...base,
      kind: 'adjustment',
      originalNumber: 'RR-2026-000100',
      snapshot: {
        ...base.snapshot,
        originalInvoiceNumber: 'RR-2026-000100',
        adjustmentReason: { en: 'Refunded seat A1', ja: 'A1返金', vi: 'Hoàn ghế A1' },
        lines: [{ ...line, unitMinor: -10000, totalMinor: -10000 }],
        totals: { netMinor: -9091, taxMinor: -909, taxRateBps: 1000, totalMinor: -10000, currency: 'JPY' },
      },
    };
    const adjPlan = planInvoiceLayout(adj, 'en', 'https://royal-racing.example/verify', monoMeasure, sampleHasGlyph);
    expect(adjPlan.demoNoticeY).toBeGreaterThanOrEqual(regular.demoNoticeY + 14);
    expect(adjPlan.reasonBlock).not.toBeNull();
    expect(adjPlan.reasonBlock!.y).toBeGreaterThanOrEqual(adjPlan.dividerY + 12);
    expect(adjPlan.metaStartY).toBeGreaterThanOrEqual(
      adjPlan.reasonBlock!.y + adjPlan.reasonBlock!.height + 14,
    );
  });
});
