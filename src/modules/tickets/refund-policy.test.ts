import { describe, expect, it } from 'vitest';
import {
  DEFAULT_REFUND_POLICY,
  quoteRefund,
  type RefundPolicy,
} from './refund-policy';

const firstRaceAt = new Date('2027-05-30T06:40:00.000Z');
const MS_PER_HOUR = 3_600_000;

function hoursBefore(hours: number): Date {
  return new Date(firstRaceAt.getTime() - hours * MS_PER_HOUR);
}

function quote(
  paidMinor: number,
  now: Date,
  policy: RefundPolicy = DEFAULT_REFUND_POLICY,
) {
  return quoteRefund({ paidMinor, firstRaceAt, now, policy });
}

describe('quoteRefund exact boundaries', () => {
  it.each([
    [168.001, 28000, 10000],
    [168, 14000, 5000],
    [48, 14000, 5000],
  ])('%s hours before race refunds %s', (hours, amountMinor, bps) => {
    expect(quote(28000, hoursBefore(hours))).toEqual({
      allowed: true,
      amountMinor,
      bps,
    });
  });

  it('handles 1ms offsets around 168h and 48h', () => {
    const at168 = hoursBefore(168);
    const at48 = hoursBefore(48);

    expect(quote(28000, new Date(at168.getTime() - 1))).toEqual({
      allowed: true,
      amountMinor: 28000,
      bps: 10000,
    });
    expect(quote(28000, new Date(at168.getTime() + 1))).toEqual({
      allowed: true,
      amountMinor: 14000,
      bps: 5000,
    });
    expect(quote(28000, new Date(at48.getTime() - 1))).toEqual({
      allowed: true,
      amountMinor: 14000,
      bps: 5000,
    });
    expect(quote(28000, new Date(at48.getTime() + 1))).toEqual({
      allowed: false,
    });
  });

  it('rejects cancellations after the race starts', () => {
    expect(quote(28000, firstRaceAt)).toEqual({ allowed: false });
    expect(quote(28000, new Date(firstRaceAt.getTime() + 60_000))).toEqual({
      allowed: false,
    });
  });
});

describe('quoteRefund rounding and amounts', () => {
  it('rounds partial refunds down without float drift', () => {
    expect(quote(12345, hoursBefore(72))).toEqual({
      allowed: true,
      amountMinor: 6172,
      bps: 5000,
    });
    expect(quote(101, hoursBefore(72))).toEqual({
      allowed: true,
      amountMinor: 50,
      bps: 5000,
    });
    expect(quote(1, hoursBefore(72))).toEqual({
      allowed: true,
      amountMinor: 0,
      bps: 5000,
    });
  });

  it('handles zero and MAX_SAFE_INTEGER safely', () => {
    expect(quote(0, hoursBefore(200))).toEqual({
      allowed: true,
      amountMinor: 0,
      bps: 10000,
    });
    expect(quote(0, hoursBefore(72))).toEqual({
      allowed: true,
      amountMinor: 0,
      bps: 5000,
    });
    expect(quote(Number.MAX_SAFE_INTEGER, hoursBefore(200))).toEqual({
      allowed: true,
      amountMinor: Number.MAX_SAFE_INTEGER,
      bps: 10000,
    });
    expect(quote(Number.MAX_SAFE_INTEGER, hoursBefore(72))).toEqual({
      allowed: true,
      amountMinor: Number((BigInt(Number.MAX_SAFE_INTEGER) * 5000n) / 10000n),
      bps: 5000,
    });
  });
});

describe('quoteRefund custom policies', () => {
  it('supports custom refund policies', () => {
    const custom: RefundPolicy = {
      fullBeforeHours: 72,
      partialBeforeHours: 24,
      partialBps: 7500,
    };
    expect(quote(1000, hoursBefore(72), custom)).toEqual({
      allowed: true,
      amountMinor: 750,
      bps: 7500,
    });
    expect(quote(1000, new Date(hoursBefore(72).getTime() - 1), custom)).toEqual({
      allowed: true,
      amountMinor: 1000,
      bps: 10000,
    });
    expect(quote(1000, new Date(hoursBefore(24).getTime() + 1), custom)).toEqual({
      allowed: false,
    });
  });

  it('avoids float drift on fractional hour thresholds', () => {
    const p14: RefundPolicy = { fullBeforeHours: 0.14, partialBeforeHours: 0.14, partialBps: 5000 };
    expect(quote(1000, new Date(firstRaceAt.getTime() - 504_000), p14)).toEqual({
      allowed: true,
      amountMinor: 500,
      bps: 5000,
    });
    const p29: RefundPolicy = { fullBeforeHours: 0.29, partialBeforeHours: 0.29, partialBps: 5000 };
    expect(quote(1000, new Date(firstRaceAt.getTime() - 1_044_000), p29)).toEqual({
      allowed: true,
      amountMinor: 500,
      bps: 5000,
    });
  });
});

describe('quoteRefund input validation', () => {
  it('rejects negative, fractional, or unsafe paidMinor values', () => {
    expect(() => quote(-1, hoursBefore(200))).toThrow(RangeError);
    expect(() => quote(10.5, hoursBefore(200))).toThrow(RangeError);
    expect(() => quote(Number.MAX_SAFE_INTEGER + 1, hoursBefore(200))).toThrow(
      RangeError,
    );
  });

  it('rejects invalid dates and malformed policies', () => {
    expect(() => quote(1000, new Date('invalid'))).toThrow(RangeError);
    expect(() =>
      quoteRefund({
        paidMinor: 1000,
        firstRaceAt: new Date('invalid'),
        now: hoursBefore(200),
        policy: DEFAULT_REFUND_POLICY,
      }),
    ).toThrow(RangeError);
    expect(() =>
      quote(1000, hoursBefore(200), {
        fullBeforeHours: 24,
        partialBeforeHours: 48,
        partialBps: 5000,
      }),
    ).toThrow(RangeError);
    expect(() =>
      quote(1000, hoursBefore(200), {
        fullBeforeHours: 168,
        partialBeforeHours: 48,
        partialBps: 10001,
      }),
    ).toThrow(RangeError);
  });
});
