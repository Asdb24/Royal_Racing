import { describe, expect, it } from 'vitest';
import { formatMoney } from './money';
import { formatInvoiceMoney } from '@/modules/invoicing';
import { formatMoneyMinor } from '@/ui/seats/format-money';

describe('formatMoney (U-5 unified formatter)', () => {
  it('omits decimal cents for whole USD amounts and uses locale separators', () => {
    expect(formatMoney(12000, 'USD', 'en')).toBe('$120');
    expect(formatMoney(12050, 'USD', 'en')).toBe('$120.50');
    expect(formatMoney(4500, 'USD', 'vi')).toBe('$45');
    expect(formatMoney(120050, 'USD', 'vi')).toBe('$1.200,50');
    expect(formatMoney(28005, 'USD', 'ja')).toBe('$280.05');
  });

  it('never renders decimals for JPY and matches viewer locale separators', () => {
    expect(formatMoney(12000, 'JPY', 'vi')).toBe('¥12.000');
    expect(formatMoney(4000, 'JPY', 'en')).toBe('¥4,000');
    expect(formatMoney(30000, 'JPY', 'ja')).toBe('¥30,000');
    expect(formatMoney(2000, 'JPY', 'vi')).toBe('¥2.000');
  });

  it('matches formatInvoiceMoney and formatMoneyMinor verbatim across locales and currencies', () => {
    for (const locale of ['en', 'ja', 'vi'] as const) {
      for (const currency of ['USD', 'JPY'] as const) {
        for (const minor of [0, 3300, 120050, 1234567890123]) {
          expect(formatInvoiceMoney(minor, currency, locale)).toBe(formatMoney(minor, currency, locale));
          expect(formatMoneyMinor(minor, currency, locale)).toBe(formatMoney(minor, currency, locale));
        }
      }
    }
  });

  it('handles zero, negative, and non-safe-integer amounts cleanly', () => {
    expect(formatMoney(0, 'USD', 'en')).toBe('$0');
    expect(formatMoney(0, 'JPY', 'ja')).toBe('¥0');
    expect(formatMoney(-1250, 'USD', 'en')).toBe('-$12.50');
    expect(formatMoney(-125050, 'USD', 'vi')).toBe('-$1.250,50');
    expect(formatMoney(-500, 'JPY', 'vi')).toBe('-¥500');
    expect(() => formatMoney(Number.NaN, 'USD', 'en')).toThrow(RangeError);
  });
});
