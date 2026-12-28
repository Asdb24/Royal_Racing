import { describe, expect, it } from 'vitest';
import { formatMoneyInput, parseMoney } from './money';

describe('parseMoney', () => {
  it('parses valid USD and JPY values into exact minor integer units', () => {
    expect(parseMoney('45', 'USD')).toEqual({ ok: true, value: 4500 });
    expect(parseMoney('45.5', 'USD')).toEqual({ ok: true, value: 4550 });
    expect(parseMoney('45.05', 'USD')).toEqual({ ok: true, value: 4505 });
    expect(parseMoney(' 0.50 ', 'USD')).toEqual({ ok: true, value: 50 });
    expect(parseMoney('12.99', 'USD')).toEqual({ ok: true, value: 1299 });
    expect(parseMoney('4000', 'JPY')).toEqual({ ok: true, value: 4000 });
    expect(parseMoney('10000000', 'JPY')).toEqual({ ok: true, value: 10000000 });
    expect(parseMoney('100000.00', 'USD')).toEqual({ ok: true, value: 10000000 });
  });

  it('rejects too-precise USD (>2 decimals) and JPY (any decimal) without silent rounding', () => {
    expect(parseMoney('12.345', 'USD')).toEqual({ ok: false, error: 'TOO_PRECISE' });
    expect(parseMoney('12.340', 'USD')).toEqual({ ok: false, error: 'TOO_PRECISE' });
    expect(parseMoney('1000.5', 'JPY')).toEqual({ ok: false, error: 'TOO_PRECISE' });
    expect(parseMoney('1000.0', 'JPY')).toEqual({ ok: false, error: 'TOO_PRECISE' });
  });

  it('rejects negative, zero, and out-of-range values', () => {
    expect(parseMoney('-1', 'USD')).toEqual({ ok: false, error: 'OUT_OF_RANGE' });
    expect(parseMoney('-100', 'JPY')).toEqual({ ok: false, error: 'OUT_OF_RANGE' });
    expect(parseMoney('0', 'USD')).toEqual({ ok: false, error: 'OUT_OF_RANGE' });
    expect(parseMoney('0.00', 'USD')).toEqual({ ok: false, error: 'OUT_OF_RANGE' });
    expect(parseMoney('0', 'JPY')).toEqual({ ok: false, error: 'OUT_OF_RANGE' });
    expect(parseMoney('100000.01', 'USD')).toEqual({ ok: false, error: 'OUT_OF_RANGE' });
    expect(parseMoney('10000001', 'JPY')).toEqual({ ok: false, error: 'OUT_OF_RANGE' });
  });

  it('rejects scientific notation, commas, letters, and blank strings', () => {
    expect(parseMoney('1e9', 'USD')).toEqual({ ok: false, error: 'FORMAT' });
    expect(parseMoney('1E4', 'JPY')).toEqual({ ok: false, error: 'FORMAT' });
    expect(parseMoney('1,000', 'JPY')).toEqual({ ok: false, error: 'FORMAT' });
    expect(parseMoney('', 'USD')).toEqual({ ok: false, error: 'FORMAT' });
    expect(parseMoney('   ', 'JPY')).toEqual({ ok: false, error: 'FORMAT' });
    expect(parseMoney('abc', 'USD')).toEqual({ ok: false, error: 'FORMAT' });
    expect(parseMoney('$45', 'USD')).toEqual({ ok: false, error: 'FORMAT' });
    expect(parseMoney('.50', 'USD')).toEqual({ ok: false, error: 'FORMAT' });
    expect(parseMoney('45.', 'USD')).toEqual({ ok: false, error: 'FORMAT' });
  });
});

describe('formatMoneyInput', () => {
  it('formats minor integer units for editable form inputs', () => {
    expect(formatMoneyInput(4500, 'USD')).toBe('45.00');
    expect(formatMoneyInput(4550, 'USD')).toBe('45.50');
    expect(formatMoneyInput(5, 'USD')).toBe('0.05');
    expect(formatMoneyInput(4000, 'JPY')).toBe('4000');
    expect(formatMoneyInput(null, 'USD')).toBe('');
  });
});
