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

export interface AdjustmentTaxInput {
  amountMinor: number;
  originalTotalMinor: number;
  originalTaxMinor: number;
  priorRefundedTotalMinor: number;
  priorRefundedTaxMinor: number;
  rateBps: number;
}

export function computeAdjustmentTaxSplit(input: AdjustmentTaxInput): TaxSplit {
  const absAmount = Math.abs(input.amountMinor);
  const absOriginalTotal = Math.abs(input.originalTotalMinor);
  const absOriginalTax = Math.abs(input.originalTaxMinor);
  const cumTotal = input.priorRefundedTotalMinor + absAmount;
  if (absAmount > 0 && absOriginalTotal > 0 && cumTotal >= absOriginalTotal) {
    const remainingTax = Math.max(0, absOriginalTax - input.priorRefundedTaxMinor);
    const taxMinor = Math.min(remainingTax, absAmount);
    return { netMinor: absAmount - taxMinor, taxMinor };
  }
  return splitTax(absAmount, input.rateBps);
}
