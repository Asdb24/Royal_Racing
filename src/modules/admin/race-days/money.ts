import type { Result } from '@/modules/identity';
import type { Currency, MoneyParseError } from '../types';

export const MAX_PRICE_MINOR: Record<Currency, number> = {
  USD: 10_000_000,
  JPY: 10_000_000,
};

const STRICT_MONEY_RE = /^(-)?(\d+)(?:\.(\d+))?$/;

export function parseMoney(
  input: string,
  currency: Currency,
): Result<number, MoneyParseError> {
  const trimmed = input.trim();
  if (trimmed.length === 0 || trimmed.length > 32) {
    return { ok: false, error: 'FORMAT' };
  }
  const match = STRICT_MONEY_RE.exec(trimmed);
  if (!match) {
    return { ok: false, error: 'FORMAT' };
  }

  const isNegative = match[1] === '-';
  const wholePart = match[2]!;
  const fracPart = match[3];
  const maxMinor = BigInt(MAX_PRICE_MINOR[currency]);

  if (currency === 'JPY') {
    if (fracPart !== undefined) {
      return { ok: false, error: 'TOO_PRECISE' };
    }
    const whole = BigInt(wholePart);
    if (isNegative || whole <= BigInt(0) || whole > maxMinor) {
      return { ok: false, error: 'OUT_OF_RANGE' };
    }
    return { ok: true, value: Number(whole) };
  }

  if (fracPart !== undefined && fracPart.length > 2) {
    return { ok: false, error: 'TOO_PRECISE' };
  }

  const paddedFrac = (fracPart ?? '').padEnd(2, '0');
  const minor = BigInt(wholePart) * BigInt(100) + BigInt(paddedFrac);
  if (isNegative || minor <= BigInt(0) || minor > maxMinor) {
    return { ok: false, error: 'OUT_OF_RANGE' };
  }
  return { ok: true, value: Number(minor) };
}

export function formatMoneyInput(priceMinor: number | null, currency: Currency): string {
  if (priceMinor === null) return '';
  if (currency === 'JPY') return String(Math.trunc(priceMinor));
  const whole = Math.floor(priceMinor / 100);
  const cents = Math.abs(priceMinor % 100);
  return `${whole}.${String(cents).padStart(2, '0')}`;
}
