import { PACKAGE_DISCOUNT_BPS_MAX, PACKAGE_DISCOUNT_BPS_MIN } from './types';

export function computeDiscountedPriceMinor(standPriceMinor: number, discountBps: number): number {
  if (!Number.isInteger(standPriceMinor) || standPriceMinor < 0) {
    throw new Error(`Invalid standPriceMinor: ${standPriceMinor}`);
  }
  if (
    !Number.isInteger(discountBps) ||
    discountBps < PACKAGE_DISCOUNT_BPS_MIN ||
    discountBps > PACKAGE_DISCOUNT_BPS_MAX
  ) {
    throw new Error(`Invalid discountBps: ${discountBps}`);
  }
  return Math.floor((standPriceMinor * (10_000 - discountBps)) / 10_000);
}

export function hasZeroDiscountedPrice(prices: readonly number[], discountBps: number): boolean {
  for (const price of prices) {
    if (computeDiscountedPriceMinor(price, discountBps) <= 0) {
      return true;
    }
  }
  return false;
}

export interface DayStandPriceEntry {
  standId: number;
  priceMinor: number;
}

export function validatePackageStandPrices(
  dayStandPrices: ReadonlyArray<ReadonlyArray<DayStandPriceEntry>>,
  discountBps: number,
): { ok: true } | { ok: false; error: 'DAYS_NOT_READY' | 'ZERO_DISCOUNTED_PRICE' } {
  if (dayStandPrices.length === 0) {
    return { ok: false, error: 'DAYS_NOT_READY' };
  }
  for (const dayPrices of dayStandPrices) {
    if (hasZeroDiscountedPrice(dayPrices.map((p) => p.priceMinor), discountBps)) {
      return { ok: false, error: 'ZERO_DISCOUNTED_PRICE' };
    }
  }
  let commonStands = new Set(dayStandPrices[0]!.map((p) => p.standId));
  for (let i = 1; i < dayStandPrices.length; i++) {
    const nextIds = new Set(dayStandPrices[i]!.map((p) => p.standId));
    commonStands = new Set([...commonStands].filter((id) => nextIds.has(id)));
  }
  if (commonStands.size === 0) {
    return { ok: false, error: 'DAYS_NOT_READY' };
  }
  return { ok: true };
}
