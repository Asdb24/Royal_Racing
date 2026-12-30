import type { Locale } from '@/i18n/routing';

export type ResaleCurrency = 'USD' | 'JPY';

export type ResalePriceParseError =
  | 'REQUIRED'
  | 'FORMAT_USD'
  | 'FORMAT_JPY'
  | 'TOO_PRECISE_USD'
  | 'TOO_PRECISE_JPY'
  | 'NON_POSITIVE'
  | 'PRICE_ABOVE_ORIGINAL';

export type ResalePriceParseResult =
  | { ok: true; minor: number }
  | { ok: false; error: ResalePriceParseError };

const SIGNED_DECIMAL_RE = /^(-)?(\d+)(?:\.(\d+))?$/;
const GROUPED_THOUSANDS_RE = /^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/;
/** Far above any ticket price; keeps a pasted wall of digits from being turned into a number. */
const MAX_WHOLE_DIGITS = 15;

const VI_GROUPED_RE = /^-?\d{1,3}(?:\.\d{3})+$/;
const VI_DECIMAL_COMMA_RE = /^-?(?:\d+|\d{1,3}(?:\.\d{3})+),\d+$/;

/** Vietnamese prices are shown as "5.000" yen and "100,50" dollars, so those spellings are read back too. */
function fromVietnameseSeparators(text: string, currency: ResaleCurrency): string {
  if (VI_DECIMAL_COMMA_RE.test(text) && !GROUPED_THOUSANDS_RE.test(text)) {
    return text.replaceAll('.', '').replace(',', '.');
  }
  return currency === 'JPY' && VI_GROUPED_RE.test(text) ? text.replaceAll('.', '') : text;
}

/** Accepts full-width digits from a Japanese keyboard and "1,200" as well as "1200". */
function normaliseTypedPrice(raw: string, currency: ResaleCurrency, locale: Locale): string {
  const typed = raw.normalize('NFKC').replace('\u2212', '-').trim();
  const text = locale === 'vi' ? fromVietnameseSeparators(typed, currency) : typed;
  return GROUPED_THOUSANDS_RE.test(text) ? text.replaceAll(',', '') : text;
}

export function parseResalePriceInput(
  raw: string,
  currency: ResaleCurrency,
  maxPriceMinor: number,
  locale: Locale = 'en',
): ResalePriceParseResult {
  const trimmed = normaliseTypedPrice(raw, currency, locale);
  if (trimmed.length === 0) {
    return { ok: false, error: 'REQUIRED' };
  }
  const match = SIGNED_DECIMAL_RE.exec(trimmed);
  if (!match) {
    return { ok: false, error: currency === 'JPY' ? 'FORMAT_JPY' : 'FORMAT_USD' };
  }

  const isNegative = match[1] === '-';
  const wholePart = match[2]!;
  const fracPart = match[3];
  const maxMinor = BigInt(maxPriceMinor);
  if (!isNegative && wholePart.replace(/^0+/, '').length > MAX_WHOLE_DIGITS) {
    return { ok: false, error: 'PRICE_ABOVE_ORIGINAL' };
  }

  if (currency === 'JPY') {
    if (fracPart !== undefined) {
      return { ok: false, error: 'TOO_PRECISE_JPY' };
    }
    const whole = BigInt(wholePart);
    if (isNegative || whole <= BigInt(0)) {
      return { ok: false, error: 'NON_POSITIVE' };
    }
    if (whole > maxMinor) {
      return { ok: false, error: 'PRICE_ABOVE_ORIGINAL' };
    }
    return { ok: true, minor: Number(whole) };
  }

  if (fracPart !== undefined && fracPart.length > 2) {
    return { ok: false, error: 'TOO_PRECISE_USD' };
  }
  const minor = BigInt(wholePart) * BigInt(100) + BigInt((fracPart ?? '').padEnd(2, '0'));
  if (isNegative || minor <= BigInt(0)) {
    return { ok: false, error: 'NON_POSITIVE' };
  }
  if (minor > maxMinor) {
    return { ok: false, error: 'PRICE_ABOVE_ORIGINAL' };
  }
  return { ok: true, minor: Number(minor) };
}

export function formatResalePriceInput(priceMinor: number, currency: ResaleCurrency): string {
  if (currency === 'JPY') {
    return String(Math.trunc(priceMinor));
  }
  const whole = Math.floor(priceMinor / 100);
  const cents = Math.abs(priceMinor % 100);
  return `${whole}.${String(cents).padStart(2, '0')}`;
}
