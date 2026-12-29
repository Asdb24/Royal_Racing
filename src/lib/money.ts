export type CurrencyCode = 'USD' | 'JPY';
export type MoneyLocale = 'en' | 'ja' | 'vi';

function groupDigits(digits: string, separator: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, separator);
}

export function formatMoney(
  minor: number,
  currency: CurrencyCode,
  locale: MoneyLocale,
): string {
  if (!Number.isSafeInteger(minor)) {
    throw new RangeError('minor must be a safe integer');
  }
  const big = BigInt(minor);
  const sign = big < 0n ? '-' : '';
  const abs = big < 0n ? -big : big;
  const thousandsSep = locale === 'vi' ? '.' : ',';
  const decimalSep = locale === 'vi' ? ',' : '.';

  if (currency === 'JPY') {
    return `${sign}¥${groupDigits(abs.toString(), thousandsSep)}`;
  }

  const whole = abs / 100n;
  const cents = abs % 100n;
  const formattedWhole = groupDigits(whole.toString(), thousandsSep);

  if (cents === 0n) {
    return `${sign}$${formattedWhole}`;
  }
  return `${sign}$${formattedWhole}${decimalSep}${cents.toString().padStart(2, '0')}`;
}
