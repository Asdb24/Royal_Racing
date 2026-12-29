import { describe, expect, it } from 'vitest';
import type { InvoiceLine } from '../snapshot';
import {
  formatInvoiceDate,
  formatInvoiceMoney,
  formatPaymentTimestamp,
  formatRaceDate,
  formatTaxRatePercent,
} from './format';
import {
  INVOICE_LABELS,
  formatLineSubtitle,
  formatLineTitle,
  formatPaymentMethod,
  formatRefundPolicySummary,
} from './labels';

const sampleTicketLine: InvoiceLine = {
  kind: 'ticket',
  raceName: { en: 'Tokyo Yushun', ja: '東京優駿', vi: 'Tokyo Yushun' },
  venueName: { en: 'Tokyo Racecourse', ja: '東京競馬場', vi: 'Trường đua Tokyo' },
  standName: { en: 'Main Grandstand', ja: 'メインスタンド', vi: 'Khán đài Chính' },
  raceDate: '2027-05-30',
  seatLabels: ['C07', 'C08'],
  unitMinor: 8000,
  quantity: 2,
  totalMinor: 16000,
};

describe('PDF money and date formatting', () => {
  it('formats JPY with no decimals and USD matching web formatMoney per locale', () => {
    expect(formatInvoiceMoney(3300, 'JPY', 'en')).toBe('¥3,300');
    expect(formatInvoiceMoney(3300, 'JPY', 'vi')).toBe('¥3.300');
    expect(formatInvoiceMoney(-3300, 'JPY', 'ja')).toBe('-¥3,300');
    expect(formatInvoiceMoney(0, 'JPY', 'en')).toBe('¥0');
    expect(formatInvoiceMoney(28000, 'USD', 'en')).toBe('$280');
    expect(formatInvoiceMoney(-14050, 'USD', 'en')).toBe('-$140.50');
    expect(formatInvoiceMoney(-140050, 'USD', 'vi')).toBe('-$1.400,50');
    expect(formatInvoiceMoney(0, 'USD', 'en')).toBe('$0');
    expect(formatInvoiceMoney(1234567890123, 'JPY', 'en')).toBe('¥1,234,567,890,123');
    expect(formatInvoiceMoney(1234567890123, 'JPY', 'vi')).toBe('¥1.234.567.890.123');
    expect(formatInvoiceMoney(1234567890123, 'USD', 'en')).toBe('$12,345,678,901.23');
    expect(formatInvoiceMoney(1234567890123, 'USD', 'vi')).toBe('$12.345.678.901,23');
  });

  it('formats race dates using US English, Japanese full-width parens, and Vietnamese', () => {
    expect(formatRaceDate('2027-05-30', 'en')).toBe('Sunday, May 30, 2027');
    expect(formatRaceDate('2027-05-30', 'ja')).toBe('2027年5月30日（日）');
    expect(formatRaceDate('2027-05-30', 'vi')).toBe('Chủ nhật, 30/05/2027');
  });

  it('formats invoice date, payment timestamp, and tax rate cleanly', () => {
    const issued = new Date('2026-12-28T07:32:00.000Z');
    expect(formatInvoiceDate(issued, 'en')).toBe('December 28, 2026');
    expect(formatInvoiceDate(issued, 'ja')).toBe('2026年12月28日');
    expect(formatInvoiceDate(issued, 'vi')).toBe('28/12/2026');
    expect(formatPaymentTimestamp('2026-12-28T07:32:00.000Z', 'en')).toContain('UTC');
    expect(formatPaymentTimestamp('2026-12-28T07:32:00.000Z', 'ja')).toContain('2026');
    expect(formatPaymentTimestamp('2026-12-28T07:32:00.000Z', 'vi')).toContain('28/12/2026');
    expect(formatTaxRatePercent(1000)).toBe('10');
    expect(formatTaxRatePercent(600)).toBe('6');
    expect(formatTaxRatePercent(825)).toBe('8.25');
  });
});

describe('INVOICE_LABELS localization isolation', () => {
  it('provides demo notices without em-dashes and full label keys for all 3 locales', () => {
    expect(INVOICE_LABELS.en.demoNotice).toBe('DEMO, no tax value');
    expect(INVOICE_LABELS.ja.demoNotice).toBe('DEMO・税務上の効力はありません');
    expect(INVOICE_LABELS.vi.demoNotice).toBe('DEMO, không có giá trị thuế');
    expect(INVOICE_LABELS.vi.colQuantity).toBe('Số lượng');
    expect(INVOICE_LABELS.en.statusLabel).toBe('Status');
    expect(INVOICE_LABELS.ja.statusLabel).toBe('状況');
    expect(INVOICE_LABELS.vi.statusLabel).toBe('Trạng thái');

    const enKeys = Object.keys(INVOICE_LABELS.en).sort();
    expect(Object.keys(INVOICE_LABELS.ja).sort()).toEqual(enKeys);
    expect(Object.keys(INVOICE_LABELS.vi).sort()).toEqual(enKeys);
    for (const locale of ['en', 'ja', 'vi'] as const) {
      for (const value of Object.values(INVOICE_LABELS[locale])) {
        expect(value).not.toMatch(/[\u2013\u2014]/);
      }
    }
  });

  it('formats payment method with cardBrand when present', () => {
    const base = {
      gateway: 'stripe' as const,
      methodLabel: { en: 'Card', ja: 'カード', vi: 'Thẻ' },
      cardBrand: 'Visa',
      cardLast4: '4242',
      transactionRef: 'pi_test',
      paidAt: '2026-12-28T07:32:00.000Z',
      status: 'paid' as const,
    };
    expect(formatPaymentMethod(base, 'en')).toBe('Visa ending in 4242');
    expect(formatPaymentMethod(base, 'ja')).toBe('Visa（下4桁 4242）');
    expect(formatPaymentMethod(base, 'vi')).toBe('Visa đuôi 4242');
    expect(formatPaymentMethod({ ...base, cardBrand: null }, 'en')).toBe('Card, ending in 4242');
    expect(formatPaymentMethod({ ...base, cardLast4: null }, 'en')).toBe('Card (Visa)');
    expect(formatPaymentMethod({ ...base, cardBrand: null, cardLast4: null }, 'en')).toBe('Card');
  });
});

describe('INVOICE_LABELS refund policy and line labels', () => {
  it('formats refund policy sentences and separates race title from date/venue subtitle', () => {
    const policy = { fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 };
    expect(formatRefundPolicySummary(policy, 'en').join(' ')).toBe(
      'Cancel more than 7 days before the first race: full refund. From 7 days to 48 hours before: 50%. Less than 48 hours: no refund. If the organiser cancels the race day: full refund.',
    );
    expect(formatRefundPolicySummary(policy, 'ja').join(' ')).toContain('全額返金');
    expect(formatRefundPolicySummary(policy, 'vi').join(' ')).toContain('hoàn 100%');
    expect(formatRefundPolicySummary({ fullBeforeHours: 168, partialBeforeHours: 1, partialBps: 5050 }, 'en').join(' ')).toContain('50.5%');
    expect(formatRefundPolicySummary({ fullBeforeHours: 168, partialBeforeHours: 1, partialBps: 5050 }, 'en').join(' ')).toContain('1 hour');

    expect(formatLineTitle(sampleTicketLine, 'en')).toBe('Tokyo Yushun');
    expect(formatLineTitle(sampleTicketLine, 'ja')).toBe('東京優駿');
    expect(formatLineTitle(sampleTicketLine, 'vi')).toBe('Tokyo Yushun');
    expect(formatLineSubtitle(sampleTicketLine, 'en')).toBe(
      'Sunday, May 30, 2027 · Tokyo Racecourse · Main Grandstand, seats C07, C08',
    );
    expect(formatLineSubtitle(sampleTicketLine, 'ja')).toBe(
      '2027年5月30日（日） 東京競馬場・メインスタンド 座席 C07、C08',
    );
    expect(formatLineSubtitle(sampleTicketLine, 'vi')).toBe(
      'Chủ nhật, 30/05/2027 · Trường đua Tokyo · Khán đài Chính, ghế C07, C08',
    );
    expect(
      formatLineSubtitle({ ...sampleTicketLine, seatLabels: ['E8'], quantity: 1 }, 'en'),
    ).toBe('Sunday, May 30, 2027 · Tokyo Racecourse · Main Grandstand, seat E8');
  });
});
