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
  it('formats JPY with no decimals and USD with two decimals deterministically', () => {
    expect(formatInvoiceMoney(3300, 'JPY')).toBe('¥3,300');
    expect(formatInvoiceMoney(-3300, 'JPY')).toBe('-¥3,300');
    expect(formatInvoiceMoney(0, 'JPY')).toBe('¥0');
    expect(formatInvoiceMoney(28000, 'USD')).toBe('$280.00');
    expect(formatInvoiceMoney(-14050, 'USD')).toBe('-$140.50');
    expect(formatInvoiceMoney(0, 'USD')).toBe('$0.00');
    expect(formatInvoiceMoney(1234567890123, 'JPY')).toBe('¥1,234,567,890,123');
    expect(formatInvoiceMoney(1234567890123, 'USD')).toBe('$12,345,678,901.23');
  });

  it('formats race dates using US English format, Japanese, and Vietnamese', () => {
    expect(formatRaceDate('2027-05-30', 'en')).toBe('Sunday, May 30, 2027');
    expect(formatRaceDate('2027-05-30', 'ja')).toBe('2027年5月30日(日)');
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
  it('provides distinct demo notices and full label keys for all 3 locales', () => {
    expect(INVOICE_LABELS.en.demoNotice).toBe('DEMO — no tax value');
    expect(INVOICE_LABELS.ja.demoNotice).toBe('DEMO・税務上の効力はありません');
    expect(INVOICE_LABELS.vi.demoNotice).toBe('DEMO, không có giá trị thuế');

    const enKeys = Object.keys(INVOICE_LABELS.en).sort();
    expect(Object.keys(INVOICE_LABELS.ja).sort()).toEqual(enKeys);
    expect(Object.keys(INVOICE_LABELS.vi).sort()).toEqual(enKeys);
  });

  it('formats refund policy and line labels without cross-language leakage', () => {
    const policy = { fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 };
    expect(formatRefundPolicySummary(policy, 'en').join(' ')).toContain('100%');
    expect(formatRefundPolicySummary(policy, 'ja').join(' ')).toContain('7日');
    expect(formatRefundPolicySummary(policy, 'vi').join(' ')).toContain('48 giờ');
    expect(formatRefundPolicySummary({ fullBeforeHours: 168, partialBeforeHours: 1, partialBps: 5050 }, 'en').join(' ')).toContain('50.5%');
    expect(formatRefundPolicySummary({ fullBeforeHours: 168, partialBeforeHours: 1, partialBps: 5050 }, 'en').join(' ')).toContain('1 hour');

    expect(formatLineTitle(sampleTicketLine, 'en')).toBe(
      'Tokyo Yushun, Sunday, May 30, 2027',
    );
    expect(formatLineTitle(sampleTicketLine, 'ja')).toBe('東京優駿（2027年5月30日(日)）');
    expect(formatLineTitle(sampleTicketLine, 'vi')).toBe(
      'Tokyo Yushun, Chủ nhật, 30/05/2027',
    );
    expect(formatLineSubtitle(sampleTicketLine, 'en')).toBe(
      'Tokyo Racecourse. Main Grandstand, seats C07, C08',
    );
    expect(formatLineSubtitle(sampleTicketLine, 'ja')).toBe(
      '東京競馬場 メインスタンド 座席 C07、C08',
    );
    expect(formatLineSubtitle(sampleTicketLine, 'vi')).toBe(
      'Trường đua Tokyo. Khán đài Chính, ghế C07, C08',
    );
    expect(
      formatLineSubtitle({ ...sampleTicketLine, seatLabels: ['E8'], quantity: 1 }, 'en'),
    ).toBe('Tokyo Racecourse. Main Grandstand, seat E8');
  });
});
