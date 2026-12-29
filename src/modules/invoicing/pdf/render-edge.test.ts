import { describe, expect, it } from 'vitest';
import type { Invoice, InvoiceLine } from '../snapshot';
import { assertPdfAccessibility, assertPdfGeometryAndQuality, inspectPdf } from './test-support/pdf-inspect';
import { renderInvoicePdf } from './render';

const VERIFY_SECRET = 'test-pdf-verify-secret-for-unit-tests-only-12';
const BASE_URL = 'https://royal-racing.example';

function makeLines(ticketCount: number, addOnCount: number): InvoiceLine[] {
  const tickets: InvoiceLine[] = Array.from({ length: ticketCount }, (_, i) => ({
    kind: 'ticket',
    raceName: {
      en: `Championship Race Day ${i + 1}`,
      ja: `第${i + 1}回東京特別競走`,
      vi: `Ngày đua vô địch số ${i + 1}`,
    },
    venueName: { en: 'Tokyo Racecourse', ja: '東京競馬場', vi: 'Trường đua Tokyo' },
    standName: { en: 'Main Grandstand', ja: 'メインスタンド', vi: 'Khán đài Chính' },
    raceDate: '2027-05-30',
    seatLabels: [`A${i + 1}`],
    unitMinor: 10000,
    quantity: 1,
    totalMinor: 10000,
  }));
  const addOns: InvoiceLine[] = Array.from({ length: addOnCount }, (_, i) => ({
    kind: 'add_on',
    addOnKind: (['parking', 'meal', 'shuttle'] as const)[i % 3]!,
    name: {
      en: `Hospitality Package ${i + 1}`,
      ja: `付帯サービス ${i + 1}`,
      vi: `Dịch vụ kèm ${i + 1}`,
    },
    venueName: { en: 'Tokyo Racecourse', ja: '東京競馬場', vi: 'Trường đua Tokyo' },
    raceDate: '2027-05-30',
    unitMinor: 2000,
    quantity: 1,
    totalMinor: 2000,
  }));
  return [...tickets, ...addOns];
}

function makeInvoice(lines: InvoiceLine[], overrides?: Partial<Invoice['snapshot']>): Invoice {
  const totalMinor = lines.reduce((sum, l) => sum + l.totalMinor, 0);
  const taxMinor = Math.floor((totalMinor * 1000) / 11000);
  const baseSnapshot: Invoice['snapshot'] = {
    orderCode: 'RR-EDGE01',
    seller: {
      name: { en: 'Royal Racing (demo)', ja: 'Royal Racing（デモ）', vi: 'Royal Racing (demo)' },
      address: {
        en: '123 Demo Boulevard, Louisville, KY',
        ja: '東京都府中市架空町1-2-3 テストビル8階',
        vi: '123 Đường Demo, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh',
      },
      supportEmail: 'support@example.com',
    },
    buyer: {
      name: 'Pat Example',
      email: 'pat@example.com',
    },
    lines,
    totals: {
      netMinor: totalMinor - taxMinor,
      taxMinor,
      taxRateBps: 1000,
      totalMinor,
      currency: 'JPY',
    },
    payment: {
      gateway: 'simulator',
      methodLabel: { en: 'Test card', ja: 'テストカード', vi: 'Thẻ thử' },
      cardBrand: 'Visa',
      cardLast4: '4242',
      transactionRef: 'pi_demo_edge',
      paidAt: '2026-12-28T07:32:00.000Z',
      status: 'paid',
    },
    refundPolicy: { fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 },
  };
  return {
    number: 'RR-2026-000200',
    kind: 'invoice',
    issuedAt: new Date('2026-12-28T07:32:00.000Z'),
    snapshot: { ...baseSnapshot, ...overrides },
  };
}

describe('renderInvoicePdf edge cases on real PDFs', () => {
  it.each([
    ['ja', 'ja-JP', '第6回東京特別競走', '付帯サービス 3'],
    ['vi', 'vi-VN', 'Ngày đua vô địch số 6', 'Dịch vụ kèm 3'],
  ] as const)('paginates 9 lines with long addresses in %s without summary-only pages', async (locale, lang, ticketMarker, addOnMarker) => {
    const invoice = makeInvoice(makeLines(6, 3), {
      buyer: {
        name: 'Pat Example',
        email: 'pat@example.com',
        billing: {
          companyName: locale === 'ja' ? '株式会社架空レーシングテストエンタープライズ' : 'Công ty TNHH Thử nghiệm Đua ngựa Mẫu Việt Nam',
          address: locale === 'ja'
            ? '東京都千代田区架空1-2-3-4-5-6 ロイヤルデモタワー20階 経理部請求書受取窓口'
            : 'Tầng 20, Toà nhà Demo, 456 Đại lộ Mẫu, Phường Bến Thành, Quận 1, TP. Hồ Chí Minh',
        },
      },
    });
    const inspected = await inspectPdf(
      await renderInvoicePdf(invoice, locale, { verifyBaseUrl: BASE_URL, verifySecret: VERIFY_SECRET }),
    );
    assertPdfGeometryAndQuality(inspected);
    assertPdfAccessibility(inspected, lang);
    expect(inspected.fullText).toContain(ticketMarker);
    expect(inspected.fullText).toContain(addOnMarker);
    expect(inspected.pageCount).toBeGreaterThanOrEqual(2);
    const lastPage = inspected.pages[inspected.pages.length - 1]!;
    expect(lastPage.structRoles).toContain('Table');
    expect(lastPage.structRoles).toContain('TD');
  });

  it('paginates 26 lines cleanly with a Table row on the summary page', async () => {
    const invoice = makeInvoice(makeLines(20, 6));
    const inspected = await inspectPdf(
      await renderInvoicePdf(invoice, 'en', { verifyBaseUrl: BASE_URL, verifySecret: VERIFY_SECRET }),
    );
    assertPdfGeometryAndQuality(inspected);
    assertPdfAccessibility(inspected, 'en-US');
    expect(inspected.fullText).toContain('Championship Race Day 1');
    expect(inspected.fullText).toContain('Championship Race Day 20');
    expect(inspected.fullText).toContain('Hospitality Package 6');
    expect(inspected.pageCount).toBeGreaterThanOrEqual(3);
    const lastPage = inspected.pages[inspected.pages.length - 1]!;
    expect(lastPage.structRoles).toContain('Table');
    expect(lastPage.structRoles).toContain('TD');
  });
});

describe('renderInvoicePdf untrusted text and extreme amounts', () => {
  it.each([
    ['株式会社🐎', '株式会社□'],
    ['شركة', '□□□□'],
    ['x'.repeat(200), 'xxxxxx'],
    ['<script>', '<script>'],
  ])('handles untrusted company name %s without overlap or overflow', async (companyName, expected) => {
    const invoice = makeInvoice(makeLines(1, 0), {
      buyer: { name: 'Pat Example', email: 'pat@example.com', billing: { companyName } },
    });
    const inspected = await inspectPdf(
      await renderInvoicePdf(invoice, 'ja', { verifyBaseUrl: BASE_URL, verifySecret: VERIFY_SECRET }),
    );
    assertPdfGeometryAndQuality(inspected);
    expect(inspected.fullText.replace(/\n/g, '')).toContain(expected);
  });

  it('keeps huge positive and negative USD/JPY amounts intact without digit truncation', async () => {
    const huge = 1_234_567_890_123;
    const baseLine = makeLines(1, 0)[0]!;
    const posUsd = makeInvoice([{ ...baseLine, unitMinor: huge, quantity: 1, totalMinor: huge }], {
      totals: { netMinor: 1_122_334_445_567, taxMinor: 112_233_444_556, taxRateBps: 1000, totalMinor: huge, currency: 'USD' },
    });
    const posInspected = await inspectPdf(
      await renderInvoicePdf(posUsd, 'en', { verifyBaseUrl: BASE_URL, verifySecret: VERIFY_SECRET }),
    );
    assertPdfGeometryAndQuality(posInspected);
    assertPdfAccessibility(posInspected, 'en-US');
    expect(posInspected.fullText.match(/\$12,345,678,901\.23/g)).toHaveLength(4);

    const negUsd: Invoice = {
      ...posUsd,
      number: 'RR-2026-000201',
      kind: 'adjustment',
      originalNumber: 'RR-2026-000200',
      snapshot: {
        ...posUsd.snapshot,
        originalInvoiceNumber: 'RR-2026-000200',
        adjustmentReason: { en: 'Full refund.', ja: '全額返金。', vi: 'Hoàn toàn bộ.' },
        lines: [{ ...baseLine, unitMinor: -huge, quantity: 1, totalMinor: -huge }],
        totals: { netMinor: -1_122_334_445_567, taxMinor: -112_233_444_556, taxRateBps: 1000, totalMinor: -huge, currency: 'USD' },
      },
    };
    const negUsdInspected = await inspectPdf(
      await renderInvoicePdf(negUsd, 'en', { verifyBaseUrl: BASE_URL, verifySecret: VERIFY_SECRET }),
    );
    assertPdfGeometryAndQuality(negUsdInspected);
    expect(negUsdInspected.fullText.match(/-\$12,345,678,901\.23/g)).toHaveLength(4);

    const negJpy: Invoice = {
      ...negUsd,
      snapshot: {
        ...negUsd.snapshot,
        totals: { ...negUsd.snapshot.totals, currency: 'JPY' },
      },
    };
    const negJpyInspected = await inspectPdf(
      await renderInvoicePdf(negJpy, 'ja', { verifyBaseUrl: BASE_URL, verifySecret: VERIFY_SECRET }),
    );
    assertPdfGeometryAndQuality(negJpyInspected);
    expect(negJpyInspected.fullText.match(/-¥1,234,567,890,123/g)).toHaveLength(4);
  });
});
