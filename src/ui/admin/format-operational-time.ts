import type { Locale } from '@/i18n/routing';
import { dateInZone, formatShortDate, viewerTimeZone } from '@/lib/dates';
import { formatReadableTimeZoneAbbr } from '@/lib/timezone-display';

export function formatOperationalDateTime(date: Date, locale: Locale): string {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    return '-';
  }
  const tz = viewerTimeZone(locale);
  const dateKey = dateInZone(date, tz);
  const shortDate = formatShortDate(dateKey, locale);
  const timeText = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date);
  const abbr = formatReadableTimeZoneAbbr(date, tz, locale);
  return `${shortDate} ${timeText} ${abbr}`;
}
