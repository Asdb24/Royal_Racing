import { formatMoney } from '@/lib/money';
import type { CurrencyCode, SeatLocale } from './types';

export function formatMoneyMinor(
  amountMinor: number,
  currency: CurrencyCode,
  locale: SeatLocale,
): string {
  const safeMinor = Number.isFinite(amountMinor) && amountMinor > 0 ? Math.round(amountMinor) : 0;
  return formatMoney(safeMinor, currency, locale);
}
