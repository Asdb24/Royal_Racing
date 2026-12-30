import { describe, expect, it } from 'vitest';
import {
  computeDiscountedPriceMinor,
  hasZeroDiscountedPrice,
  validatePackageStandPrices,
} from './pricing';

describe('computeDiscountedPriceMinor', () => {
  it('returns the full stand price when discount is 0 bps', () => {
    expect(computeDiscountedPriceMinor(10_000, 0)).toBe(10_000);
    expect(computeDiscountedPriceMinor(3_599, 0)).toBe(3_599);
  });

  it('floors fractional discounts for both USD cents and JPY yen', () => {
    expect(computeDiscountedPriceMinor(10_001, 1_500)).toBe(8_500);
    expect(computeDiscountedPriceMinor(1_000, 1_500)).toBe(850);
    expect(computeDiscountedPriceMinor(999, 5_000)).toBe(499);
    expect(computeDiscountedPriceMinor(1, 5_000)).toBe(0);
    expect(computeDiscountedPriceMinor(2, 5_000)).toBe(1);
  });

  it('ensures summed line prices match exact discounted totals without rounding drift', () => {
    const linePrices = [10_001, 10_001, 10_001];
    const discounted = linePrices.map((p) => computeDiscountedPriceMinor(p, 1_500));
    expect(discounted).toEqual([8_500, 8_500, 8_500]);
    expect(discounted.reduce((a, b) => a + b, 0)).toBe(25_500);
  });

  it('rejects out-of-range discountBps values or negative prices', () => {
    expect(() => computeDiscountedPriceMinor(1_000, -1)).toThrow();
    expect(() => computeDiscountedPriceMinor(1_000, 5_001)).toThrow();
    expect(() => computeDiscountedPriceMinor(-100, 1_000)).toThrow();
  });
});

describe('hasZeroDiscountedPrice and validatePackageStandPrices', () => {
  it('flags any price that rounds down to 0 or below', () => {
    expect(hasZeroDiscountedPrice([100, 200], 5_000)).toBe(false);
    expect(hasZeroDiscountedPrice([1, 200], 5_000)).toBe(true);
    expect(hasZeroDiscountedPrice([100, 0], 0)).toBe(true);
  });

  it('requires at least one reserved stand priced across every package day', () => {
    const ok = validatePackageStandPrices(
      [
        [
          { standId: 1, priceMinor: 10_000 },
          { standId: 2, priceMinor: 20_000 },
        ],
        [
          { standId: 1, priceMinor: 12_000 },
          { standId: 2, priceMinor: 22_000 },
        ],
      ],
      1_500,
    );
    expect(ok).toEqual({ ok: true });

    const missingCommon = validatePackageStandPrices(
      [
        [{ standId: 1, priceMinor: 10_000 }],
        [{ standId: 2, priceMinor: 12_000 }],
      ],
      0,
    );
    expect(missingCommon).toEqual({ ok: false, error: 'DAYS_NOT_READY' });

    const zeroDiscounted = validatePackageStandPrices(
      [
        [{ standId: 1, priceMinor: 10_000 }],
        [{ standId: 1, priceMinor: 1 }],
      ],
      5_000,
    );
    expect(zeroDiscounted).toEqual({ ok: false, error: 'ZERO_DISCOUNTED_PRICE' });
  });
});
