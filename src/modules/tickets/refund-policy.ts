import { DEFAULT_REFUND_POLICY_VALUES } from '@/lib/baseline-defaults';

const MS_PER_HOUR = 3_600_000;
const BPS_SCALE = 10_000n;

export type RefundPolicy = {
  fullBeforeHours: number;
  partialBeforeHours: number;
  partialBps: number;
};

export const DEFAULT_REFUND_POLICY: RefundPolicy = DEFAULT_REFUND_POLICY_VALUES;

export type RefundQuoteInput = {
  paidMinor: number;
  firstRaceAt: Date;
  now: Date;
  policy: RefundPolicy;
};

export type RefundQuote =
  | { allowed: true; amountMinor: number; bps: number }
  | { allowed: false };

function assertValidPolicy(policy: RefundPolicy): void {
  if (
    !Number.isFinite(policy.fullBeforeHours) ||
    policy.fullBeforeHours < 0 ||
    !Number.isFinite(policy.partialBeforeHours) ||
    policy.partialBeforeHours < 0 ||
    policy.fullBeforeHours < policy.partialBeforeHours
  ) {
    throw new RangeError('Invalid refund policy hour thresholds');
  }
  if (
    !Number.isInteger(policy.partialBps) ||
    policy.partialBps < 0 ||
    policy.partialBps > Number(BPS_SCALE)
  ) {
    throw new RangeError('Refund policy partialBps must be an integer in 0..10000');
  }
}

export function quoteRefund(input: RefundQuoteInput): RefundQuote {
  const { paidMinor, firstRaceAt, now, policy } = input;
  if (!Number.isSafeInteger(paidMinor) || paidMinor < 0) {
    throw new RangeError('paidMinor must be a non-negative safe integer');
  }
  const firstMs = firstRaceAt.getTime();
  const nowMs = now.getTime();
  if (!Number.isFinite(firstMs) || !Number.isFinite(nowMs)) {
    throw new RangeError('firstRaceAt and now must be valid dates');
  }
  assertValidPolicy(policy);

  const remainingMs = firstMs - nowMs;
  const fullCutoffMs = Math.round(policy.fullBeforeHours * MS_PER_HOUR);
  const partialCutoffMs = Math.round(policy.partialBeforeHours * MS_PER_HOUR);

  if (remainingMs > fullCutoffMs) {
    return { allowed: true, amountMinor: paidMinor, bps: Number(BPS_SCALE) };
  }
  if (remainingMs >= partialCutoffMs) {
    const amountMinor = Number(
      (BigInt(paidMinor) * BigInt(policy.partialBps)) / BPS_SCALE,
    );
    return { allowed: true, amountMinor, bps: policy.partialBps };
  }
  return { allowed: false };
}
