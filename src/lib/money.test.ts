import { describe, expect, it } from 'vitest';
import { formatMoney } from './money';

describe('formatMoney', () => {
  it('omits decimal cents for whole USD amounts and preserves non-zero cents', () => {
    expect(formatMoney(12000, 'USD', 'en')).toBe('$120');
    expect(formatMoney(12050, 'USD', 'en')).toBe('$120.50');
    expect(formatMoney(4500, 'USD', 'vi')).toBe('$45');
    expect(formatMoney(28005, 'USD', 'ja')).toBe('$280.05');
  });

  it('never renders decimals for JPY in any locale', () => {
    expect(formatMoney(12000, 'JPY', 'vi')).toBe('¥12,000');
    expect(formatMoney(4000, 'JPY', 'en')).toBe('¥4,000');
    expect(formatMoney(30000, 'JPY', 'ja')).toBe('¥30,000');
    expect(formatMoney(2000, 'JPY', 'vi')).toBe('¥2,000');
  });

  it('handles zero and negative amounts cleanly', () => {
    expect(formatMoney(0, 'USD', 'en')).toBe('$0');
    expect(formatMoney(0, 'JPY', 'ja')).toBe('¥0');
    expect(formatMoney(-1250, 'USD', 'en')).toBe('-$12.50');
    expect(formatMoney(-500, 'JPY', 'vi')).toBe('-¥500');
  });
});
