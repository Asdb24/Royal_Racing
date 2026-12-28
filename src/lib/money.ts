import type { Locale } from '@/i18n/routing';

export type CurrencyCode = 'USD' | 'JPY';

export function formatMoney(
  minor: number,
  currency: CurrencyCode,
  _locale: Locale,
): string {
  void _locale;
  const isNegative = minor < 0;
  const absMinor = Math.abs(minor);
  const sign = isNegative ? '-' : '';

  if (currency === 'JPY') {
    const whole = Math.round(absMinor);
    const formatted = new Intl.NumberFormat('en-US', {
      maximumFractionDigits: 0,
    }).format(whole);
    return `${sign}¥${formatted}`;
  }

  const whole = Math.floor(absMinor / 100);
  const cents = Math.round(absMinor % 100);
  const formattedWhole = new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 0,
  }).format(whole);

  if (cents === 0) {
    return `${sign}$${formattedWhole}`;
  }
  return `${sign}$${formattedWhole}.${String(cents).padStart(2, '0')}`;
}
