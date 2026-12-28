const BPS_SCALE = 10_000n;
const MAX_RATE_BPS = 100_000;

export type TaxSplit = {
  netMinor: number;
  taxMinor: number;
};

export function splitTax(totalMinor: number, rateBps: number): TaxSplit {
  if (!Number.isSafeInteger(totalMinor) || totalMinor < 0) {
    throw new RangeError('totalMinor must be a non-negative safe integer');
  }
  if (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > MAX_RATE_BPS) {
    throw new RangeError('rateBps must be an integer in 0..100000');
  }
  const total = BigInt(totalMinor);
  const rate = BigInt(rateBps);
  const taxMinor = Number((total * rate) / (BPS_SCALE + rate));
  const netMinor = totalMinor - taxMinor;
  return { netMinor, taxMinor };
}
