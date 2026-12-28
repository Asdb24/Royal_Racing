import type { Currency, Locale } from '../snapshot';

const EN_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

const EN_WEEKDAYS = [
  'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday',
] as const;

const JA_WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'] as const;

const VI_WEEKDAYS = [
  'Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy',
] as const;

function groupDigits(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function formatInvoiceMoney(minor: number, currency: Currency): string {
  if (!Number.isSafeInteger(minor)) {
    throw new RangeError('minor must be a safe integer');
  }
  const big = BigInt(minor);
  const sign = big < 0n ? '-' : '';
  const abs = big < 0n ? -big : big;

  if (currency === 'JPY') {
    return `${sign}¥${groupDigits(abs.toString())}`;
  }
  const whole = abs / 100n;
  const cents = (abs % 100n).toString().padStart(2, '0');
  return `${sign}$${groupDigits(whole.toString())}.${cents}`;
}

export function formatInvoiceDate(date: Date, locale: Locale): string {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth();
  const d = date.getUTCDate();
  const mm = String(m + 1).padStart(2, '0');
  const dd = String(d).padStart(2, '0');

  if (locale === 'ja') return `${y}年${m + 1}月${d}日`;
  if (locale === 'vi') return `${dd}/${mm}/${y}`;
  return `${EN_MONTHS[m]} ${d}, ${y}`;
}

export function formatRaceDate(isoDate: string, locale: Locale): string {
  const [yStr, mStr, dStr] = isoDate.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const wd = dt.getUTCDay();
  const mm = String(m).padStart(2, '0');
  const dd = String(d).padStart(2, '0');

  if (locale === 'ja') {
    return `${y}年${m}月${d}日（${JA_WEEKDAYS[wd]}）`;
  }
  if (locale === 'vi') {
    return `${VI_WEEKDAYS[wd]}, ${dd}/${mm}/${y}`;
  }
  return `${EN_WEEKDAYS[wd]}, ${EN_MONTHS[m - 1]} ${d}, ${y}`;
}

export function formatPaymentTimestamp(isoTimestamp: string, locale: Locale): string {
  const date = new Date(isoTimestamp);
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const min = String(date.getUTCMinutes()).padStart(2, '0');
  const datePart = formatInvoiceDate(date, locale);
  if (locale === 'ja') return `${datePart} ${hh}:${min} UTC`;
  if (locale === 'vi') return `${datePart}, ${hh}:${min} UTC`;
  return `${datePart}, ${hh}:${min} UTC`;
}

export function formatTaxRatePercent(rateBps: number): string {
  const whole = Math.floor(rateBps / 100);
  const frac = rateBps % 100;
  if (frac === 0) return String(whole);
  return `${whole}.${String(frac).padStart(2, '0').replace(/0+$/, '')}`;
}

export function formatHoursLabel(hours: number, locale: Locale): string {
  if (hours % 24 === 0 && hours >= 72) {
    const days = hours / 24;
    if (locale === 'ja') return `${days}日`;
    if (locale === 'vi') return `${days} ngày`;
    return `${days} days`;
  }
  if (locale === 'ja') return `${hours}時間`;
  if (locale === 'vi') return `${hours} giờ`;
  return hours === 1 ? '1 hour' : `${hours} hours`;
}
