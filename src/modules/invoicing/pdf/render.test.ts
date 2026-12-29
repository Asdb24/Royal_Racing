import { describe, expect, it } from 'vitest';
import { formatMoney } from '@/lib/money';
import type { Invoice, Locale } from '../snapshot';
import { buildInvoiceVerifyUrl } from '../verify';
import { INVOICE_LABELS } from './labels';
import { assertPdfAccessibility, assertPdfGeometryAndQuality, inspectPdf } from './test-support/pdf-inspect';
import { resolveInvoiceFontPaths } from './pdfkit-runtime';
import { renderInvoicePdf } from './render';

const VERIFY_SECRET = 'test-pdf-verify-secret-for-unit-tests-only-12';
const BASE_URL = 'https://royal-racing.example';

function makeStandardInvoice(overrides?: Partial<Invoice>): Invoice {
  const base: Invoice = {
    number: 'RR-2026-000124',
    kind: 'invoice',
    issuedAt: new Date('2026-12-28T07:32:00.000Z'),
    snapshot: {
      orderCode: 'RR-8F3K2Q',
      seller: {
        name: { en: 'Royal Racing (demo)', ja: 'Royal Racing（デモ）', vi: 'Royal Racing (demo)' },
        address: { en: '123 Demo Way, Louisville', ja: '東京都府中市架空町1-2-3', vi: '123 Đường Demo, Quận 1' },
        supportEmail: 'support@example.com',
      },
      buyer: { name: 'Alex Example', email: 'alex@example.com' },
      lines: [
        {
          kind: 'ticket',
          raceName: { en: 'Tokyo Yushun', ja: '東京優駿', vi: 'Tokyo Yushun' },
          venueName: { en: 'Tokyo Racecourse', ja: '東京競馬場', vi: 'Trường đua Tokyo' },
          standName: { en: 'Main Grandstand', ja: 'メインスタンド', vi: 'Khán đài Chính' },
          raceDate: '2027-05-30',
          seatLabels: ['E8'],
          unitMinor: 3300,
          quantity: 1,
          totalMinor: 3300,
        },
      ],
      totals: { netMinor: 3000, taxMinor: 300, taxRateBps: 1000, totalMinor: 3300, currency: 'JPY' },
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
    },
  };
  return { ...base, ...overrides };
}

function makeAdjustmentInvoice(): Invoice {
  const base = makeStandardInvoice();
  const line = base.snapshot.lines[0]!;
  return makeStandardInvoice({
    number: 'RR-2026-000125',
    kind: 'adjustment',
    originalNumber: 'RR-2026-000124',
    snapshot: {
      ...base.snapshot,
      originalInvoiceNumber: 'RR-2026-000124',
      adjustmentReason: {
        en: 'Customer cancelled seat E8 more than 48 hours before the first race.',
        ja: '第1競走の発走48時間前より前に座席E8をキャンセルしたため返金します。',
        vi: 'Khách hàng huỷ ghế E8 trước giờ xuất phát chặng đầu trên 48 giờ.',
      },
      lines: [{ ...line, unitMinor: -1650, totalMinor: -1650 }],
      totals: { netMinor: -1500, taxMinor: -150, taxRateBps: 1000, totalMinor: -1650, currency: 'JPY' },
      payment: { ...base.snapshot.payment, status: 'partially_refunded' },
    },
  });
}

describe('renderInvoicePdf real PDF output (standard)', () => {
  it.each([
    ['en', 'en-US', 'Status: Paid', 'Visa ending in 4242', 'Sunday, May 30, 2027', 'Quantity'],
    ['ja', 'ja-JP', '状況: お支払い済み', 'Visa（下4桁 4242）', '2027年5月30日（日）', '数量'],
    ['vi', 'vi-VN', 'Trạng thái: Đã thanh toán', 'Visa đuôi 4242', 'Chủ nhật, 30/05/2027', 'Số lượng'],
  ] as const)(
    'renders valid, accessible, non-overlapping %s PDF with links',
    async (locale, lang, statusText, cardText, raceDate, qtyHeading) => {
      const invoice = makeStandardInvoice();
      const verifyUrl = buildInvoiceVerifyUrl(BASE_URL, invoice.number, VERIFY_SECRET, locale);
      const pdfBytes = await renderInvoicePdf(invoice, locale, {
        verifyBaseUrl: BASE_URL,
        verifySecret: VERIFY_SECRET,
      });
      const inspected = await inspectPdf(pdfBytes);

      assertPdfGeometryAndQuality(inspected);
      assertPdfAccessibility(inspected, lang);
      for (const expected of [
        'Royal Racing',
        'RR-2026-000124',
        'RR-8F3K2Q',
        'Alex Example',
        'alex@example.com',
        'support@example.com',
        'E8',
        formatMoney(3300, 'JPY', locale),
        statusText,
        cardText,
        raceDate,
        qtyHeading,
        INVOICE_LABELS[locale].demoNotice,
      ]) {
        expect(inspected.fullText).toContain(expected);
      }
      expect(inspected.allLinks.map((l) => l.url)).toContain('mailto:support@example.com');
      expect(inspected.allLinks.map((l) => l.url)).toContain(verifyUrl);
    },
  );

  it('keeps identical amounts, no cross-language leakage, and deterministic bytes', async () => {
    const invoice = makeStandardInvoice();
    const opts = { verifyBaseUrl: BASE_URL, verifySecret: VERIFY_SECRET };
    const locales: Locale[] = ['en', 'ja', 'vi'];
    const buffers = await Promise.all(locales.map((l) => renderInvoicePdf(invoice, l, opts)));
    const inspected = await Promise.all(buffers.map((b) => inspectPdf(b)));
    const amounts = inspected.map((d) => d.fullText.match(/¥[\d,.]+/g));
    expect(amounts[0]).toEqual(amounts[1]);
    expect(amounts[2]).toEqual(amounts[0]?.map((a) => a.replace(/,/g, '.')));
    expect(inspected[0]!.fullText).not.toMatch(/[ぁ-んァ-ン一-龯]/);
    expect(inspected[2]!.fullText).not.toMatch(/[ぁ-んァ-ン一-龯]/);
    expect(inspected[1]!.fullText).not.toContain('Khán đài');

    const secondEn = await renderInvoicePdf(invoice, 'en', opts);
    expect(Buffer.from(buffers[0]!).equals(Buffer.from(secondEn))).toBe(true);
  });
});

describe('renderInvoicePdf real PDF output (adjustments and fonts)', () => {
  it.each([
    ['en', 'en-US', 'Reason:', 'Status: Partially refunded'],
    ['ja', 'ja-JP', '理由:', '状況: 一部返金済み'],
    ['vi', 'vi-VN', 'Lý do:', 'Trạng thái: Hoàn một phần'],
  ] as const)('renders %s adjustment note cleanly with reason block', async (locale, lang, reasonPrefix, statusText) => {
    const adj = makeAdjustmentInvoice();
    const pdfBytes = await renderInvoicePdf(adj, locale, {
      verifyBaseUrl: BASE_URL,
      verifySecret: VERIFY_SECRET,
    });
    const inspected = await inspectPdf(pdfBytes);
    assertPdfGeometryAndQuality(inspected);
    assertPdfAccessibility(inspected, lang);
    expect(inspected.fullText).toContain('RR-2026-000124');
    expect(inspected.fullText).toContain(formatMoney(-1650, 'JPY', locale));
    expect(inspected.fullText).toContain(reasonPrefix);
    expect(inspected.fullText).toContain(statusText);
  });

  it('throws a clear missing-font error without npm install hints', () => {
    expect(() => resolveInvoiceFontPaths('/nonexistent-royal-racing-font-dir')).toThrow(
      /Missing invoice regular font file/,
    );
    expect(() => resolveInvoiceFontPaths('/nonexistent-royal-racing-font-dir')).not.toThrow(
      /npm install/i,
    );
  });
});
