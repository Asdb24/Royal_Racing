import { describe, expect, it } from 'vitest';
import { formatResalePriceInput, parseResalePriceInput } from './seller-price-parse';

describe('parseResalePriceInput', () => {
  it('parses valid JPY whole-yen amounts within max price', () => {
    expect(parseResalePriceInput('5000', 'JPY', 5000)).toEqual({ ok: true, minor: 5000 });
    expect(parseResalePriceInput(' 3200 ', 'JPY', 5000)).toEqual({ ok: true, minor: 3200 });
    expect(parseResalePriceInput('1', 'JPY', 5000)).toEqual({ ok: true, minor: 1 });
    expect(parseResalePriceInput('00500', 'JPY', 5000)).toEqual({ ok: true, minor: 500 });
  });

  it('accepts full-width digits and grouped thousands', () => {
    expect(parseResalePriceInput('４，５００', 'JPY', 5000)).toEqual({ ok: true, minor: 4500 });
    expect(parseResalePriceInput('4,500', 'JPY', 5000)).toEqual({ ok: true, minor: 4500 });
    expect(parseResalePriceInput('1,000.50', 'USD', 200000)).toEqual({ ok: true, minor: 100050 });
  });

  it('rejects invalid, decimal, zero, negative, or over-cap JPY amounts', () => {
    expect(parseResalePriceInput('', 'JPY', 5000)).toEqual({ ok: false, error: 'REQUIRED' });
    expect(parseResalePriceInput('   ', 'JPY', 5000)).toEqual({ ok: false, error: 'REQUIRED' });
    expect(parseResalePriceInput('5000.0', 'JPY', 5000)).toEqual({ ok: false, error: 'TOO_PRECISE_JPY' });
    expect(parseResalePriceInput('5000.5', 'JPY', 5000)).toEqual({ ok: false, error: 'TOO_PRECISE_JPY' });
    expect(parseResalePriceInput('0', 'JPY', 5000)).toEqual({ ok: false, error: 'NON_POSITIVE' });
    expect(parseResalePriceInput('-100', 'JPY', 5000)).toEqual({ ok: false, error: 'NON_POSITIVE' });
    expect(parseResalePriceInput('5001', 'JPY', 5000)).toEqual({ ok: false, error: 'PRICE_ABOVE_ORIGINAL' });
    expect(parseResalePriceInput('1,00', 'JPY', 5000)).toEqual({ ok: false, error: 'FORMAT_JPY' });
    expect(parseResalePriceInput('9'.repeat(100_000), 'JPY', 5000)).toEqual({ ok: false, error: 'PRICE_ABOVE_ORIGINAL' });
    expect(parseResalePriceInput('abc', 'JPY', 5000)).toEqual({ ok: false, error: 'FORMAT_JPY' });
    expect(parseResalePriceInput('999999999999999999999999', 'JPY', 5000)).toEqual({ ok: false, error: 'PRICE_ABOVE_ORIGINAL' });
  });

  it('parses valid USD amounts without floating point drift', () => {
    expect(parseResalePriceInput('100', 'USD', 10000)).toEqual({ ok: true, minor: 10000 });
    expect(parseResalePriceInput('19.99', 'USD', 10000)).toEqual({ ok: true, minor: 1999 });
    expect(parseResalePriceInput('19.9', 'USD', 10000)).toEqual({ ok: true, minor: 1990 });
    expect(parseResalePriceInput('0.01', 'USD', 10000)).toEqual({ ok: true, minor: 1 });
    expect(parseResalePriceInput(' 85.50 ', 'USD', 10000)).toEqual({ ok: true, minor: 8550 });
    expect(parseResalePriceInput('1.15', 'USD', 10000)).toEqual({ ok: true, minor: 115 });
    expect(parseResalePriceInput('29.99', 'USD', 2999)).toEqual({ ok: true, minor: 2999 });
  });

  it('rejects invalid, over-precise, zero, negative, or over-cap USD amounts', () => {
    expect(parseResalePriceInput('', 'USD', 10000)).toEqual({ ok: false, error: 'REQUIRED' });
    expect(parseResalePriceInput('19.999', 'USD', 10000)).toEqual({ ok: false, error: 'TOO_PRECISE_USD' });
    expect(parseResalePriceInput('19.000', 'USD', 10000)).toEqual({ ok: false, error: 'TOO_PRECISE_USD' });
    expect(parseResalePriceInput('0', 'USD', 10000)).toEqual({ ok: false, error: 'NON_POSITIVE' });
    expect(parseResalePriceInput('0.00', 'USD', 10000)).toEqual({ ok: false, error: 'NON_POSITIVE' });
    expect(parseResalePriceInput('-1', 'USD', 10000)).toEqual({ ok: false, error: 'NON_POSITIVE' });
    expect(parseResalePriceInput('-0.50', 'USD', 10000)).toEqual({ ok: false, error: 'NON_POSITIVE' });
    expect(parseResalePriceInput('100.01', 'USD', 10000)).toEqual({ ok: false, error: 'PRICE_ABOVE_ORIGINAL' });
    expect(parseResalePriceInput('85,50', 'USD', 200000)).toEqual({ ok: false, error: 'FORMAT_USD' });
    expect(parseResalePriceInput('10.', 'USD', 10000)).toEqual({ ok: false, error: 'FORMAT_USD' });
    expect(parseResalePriceInput('.50', 'USD', 10000)).toEqual({ ok: false, error: 'FORMAT_USD' });
    expect(parseResalePriceInput('abc', 'USD', 10000)).toEqual({ ok: false, error: 'FORMAT_USD' });
    expect(parseResalePriceInput('9999999999999999999999.99', 'USD', 10000)).toEqual({ ok: false, error: 'PRICE_ABOVE_ORIGINAL' });
  });
});

describe('separators in a typed resale price', () => {
  it('reads a typographic minus sign as a negative price', () => {
    expect(parseResalePriceInput('\u2212100', 'JPY', 5000)).toEqual({ ok: false, error: 'NON_POSITIVE' });
  });

  it('accepts the separators that Vietnamese prices are shown with', () => {
    expect(parseResalePriceInput('5.000', 'JPY', 5000, 'vi')).toEqual({ ok: true, minor: 5000 });
    expect(parseResalePriceInput('100,50', 'USD', 200000, 'vi')).toEqual({ ok: true, minor: 10050 });
    expect(parseResalePriceInput('1.000,50', 'USD', 200000, 'vi')).toEqual({ ok: true, minor: 100050 });
    expect(parseResalePriceInput('85.50', 'USD', 200000, 'vi')).toEqual({ ok: true, minor: 8550 });
    expect(parseResalePriceInput('1.000', 'USD', 200000, 'vi')).toEqual({ ok: false, error: 'TOO_PRECISE_USD' });
    expect(parseResalePriceInput('5,5', 'JPY', 5000, 'vi')).toEqual({ ok: false, error: 'TOO_PRECISE_JPY' });
  });
});

describe('formatResalePriceInput', () => {
  it('formats JPY without decimals and USD with two decimals', () => {
    expect(formatResalePriceInput(5000, 'JPY')).toBe('5000');
    expect(formatResalePriceInput(10000, 'USD')).toBe('100.00');
    expect(formatResalePriceInput(1905, 'USD')).toBe('19.05');
    expect(formatResalePriceInput(1, 'USD')).toBe('0.01');
  });
});
