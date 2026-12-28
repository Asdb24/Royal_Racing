import { describe, expect, it } from 'vitest';
import { formatNumber, formatPercent } from './numbers';

describe('formatNumber', () => {
  it('formats integers with locale grouping', () => {
    expect(formatNumber(1234567, 'en')).toBe('1,234,567');
    expect(formatNumber(1234567, 'ja')).toBe('1,234,567');
    expect(formatNumber(1234567, 'vi')).toBe('1.234.567');
  });

  it('supports Intl options such as decimal places', () => {
    expect(formatNumber(12.5, 'en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })).toBe('12.50');
    expect(formatNumber(12.5, 'vi', { minimumFractionDigits: 2, maximumFractionDigits: 2 })).toBe('12,50');
  });

  it('handles zero and negative numbers', () => {
    expect(formatNumber(0, 'en')).toBe('0');
    expect(formatNumber(-2400, 'en')).toBe('-2,400');
  });
});

describe('formatPercent', () => {
  it('formats ratios as percentages across locales', () => {
    expect(formatPercent(0.5, 'en')).toBe('50%');
    expect(formatPercent(0.753, 'en', 1)).toBe('75.3%');
    expect(formatPercent(0.753, 'vi', 1)).toBe('75,3%');
    expect(formatPercent(0.25, 'ja')).toBe('25%');
  });
});
