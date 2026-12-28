import { describe, expect, it } from 'vitest';
import { splitTax } from './tax';

describe('splitTax exact integer calculations', () => {
  it.each([
    [28000, 600],
    [3300, 1000],
    [1, 1000],
    [0, 600],
    [18000, 1000],
  ])('netMinor + taxMinor equals totalMinor for (%s, %s bps)', (total, rateBps) => {
    const split = splitTax(total, rateBps);
    expect(split.netMinor + split.taxMinor).toBe(total);
    expect(split.netMinor).toBeGreaterThanOrEqual(0);
    expect(split.taxMinor).toBeGreaterThanOrEqual(0);
  });

  it('computes tax-inclusive floors accurately', () => {
    expect(splitTax(3300, 1000)).toEqual({ netMinor: 3000, taxMinor: 300 });
    expect(splitTax(18000, 1000)).toEqual({ netMinor: 16364, taxMinor: 1636 });
    expect(splitTax(1, 1000)).toEqual({ netMinor: 1, taxMinor: 0 });
    expect(splitTax(0, 600)).toEqual({ netMinor: 0, taxMinor: 0 });
    expect(splitTax(28000, 0)).toEqual({ netMinor: 28000, taxMinor: 0 });
  });

  it('handles huge safe integers without overflow or float rounding', () => {
    const large = 1_000_000_000_000;
    const largeSplit = splitTax(large, 1000);
    expect(largeSplit.netMinor + largeSplit.taxMinor).toBe(large);
    expect(largeSplit.taxMinor).toBe(90_909_090_909);

    const maxSplit = splitTax(Number.MAX_SAFE_INTEGER, 1000);
    expect(maxSplit.netMinor + maxSplit.taxMinor).toBe(Number.MAX_SAFE_INTEGER);
    expect(Number.isSafeInteger(maxSplit.netMinor)).toBe(true);
    expect(Number.isSafeInteger(maxSplit.taxMinor)).toBe(true);
  });
});

describe('splitTax input validation', () => {
  it('rejects negative, fractional, or unsafe inputs', () => {
    expect(() => splitTax(-1, 600)).toThrow(RangeError);
    expect(() => splitTax(100.5, 600)).toThrow(RangeError);
    expect(() => splitTax(Number.MAX_SAFE_INTEGER + 1, 600)).toThrow(RangeError);
    expect(() => splitTax(1000, -1)).toThrow(RangeError);
    expect(() => splitTax(1000, 100_001)).toThrow(RangeError);
    expect(() => splitTax(1000, 6.5)).toThrow(RangeError);
  });
});
