import type { Locale } from '@/i18n/routing';
import { formatShortDate } from './dates';

function splitYmd(dateStr: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) {
    throw new Error(`Invalid date format (expected YYYY-MM-DD): ${dateStr}`);
  }
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

function enMonthShort(year: number, month: number, day: number): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

export function formatShortDateRange(
  startDate: string,
  endDate: string | null,
  locale: Locale,
): string {
  if (!endDate || endDate === startDate) {
    return formatShortDate(startDate, locale);
  }
  const s = splitYmd(startDate);
  const e = splitYmd(endDate);
  const pad = (n: number) => String(n).padStart(2, '0');

  if (locale === 'ja') {
    if (s.year === e.year && s.month === e.month) {
      return `${s.year}年${s.month}月${s.day}日〜${e.day}日`;
    }
    if (s.year === e.year) {
      return `${s.year}年${s.month}月${s.day}日〜${e.month}月${e.day}日`;
    }
    return `${s.year}年${s.month}月${s.day}日〜${e.year}年${e.month}月${e.day}日`;
  }

  if (locale === 'vi') {
    if (s.year === e.year && s.month === e.month) {
      return `${pad(s.day)}–${pad(e.day)}/${pad(s.month)}/${s.year}`;
    }
    if (s.year === e.year) {
      return `${pad(s.day)}/${pad(s.month)}–${pad(e.day)}/${pad(e.month)}/${s.year}`;
    }
    return `${pad(s.day)}/${pad(s.month)}/${s.year}–${pad(e.day)}/${pad(e.month)}/${e.year}`;
  }

  const startMon = enMonthShort(s.year, s.month, s.day);
  const endMon = enMonthShort(e.year, e.month, e.day);
  if (s.year === e.year && s.month === e.month) {
    return `${startMon} ${s.day}–${e.day}, ${s.year}`;
  }
  if (s.year === e.year) {
    return `${startMon} ${s.day} – ${endMon} ${e.day}, ${s.year}`;
  }
  return `${startMon} ${s.day}, ${s.year} – ${endMon} ${e.day}, ${e.year}`;
}
