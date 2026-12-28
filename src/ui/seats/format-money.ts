import type { CurrencyCode, SeatLocale } from './types';

const NUMBER_LOCALE: Record<SeatLocale, string> = {
  en: 'en-US',
  ja: 'ja-JP',
  vi: 'vi-VN',
};

const FORMATTER_CACHE = new Map<string, Intl.NumberFormat>();

function getFormatter(intlLocale: string, decimals: 0 | 2): Intl.NumberFormat {
  const key = `${intlLocale}|${decimals}`;
  const cached = FORMATTER_CACHE.get(key);
  if (cached) return cached;
  const created = new Intl.NumberFormat(intlLocale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  FORMATTER_CACHE.set(key, created);
  return created;
}

export function formatMoneyMinor(
  amountMinor: number,
  currency: CurrencyCode,
  locale: SeatLocale,
): string {
  const safeMinor = Number.isFinite(amountMinor) && amountMinor > 0 ? Math.round(amountMinor) : 0;
  const intlLocale = NUMBER_LOCALE[locale] ?? 'en-US';

  if (currency === 'JPY') {
    return `¥${getFormatter(intlLocale, 0).format(safeMinor)}`;
  }

  const wholeDollars = safeMinor % 100 === 0;
  return `$${getFormatter(intlLocale, wholeDollars ? 0 : 2).format(safeMinor / 100)}`;
}
