import {
  dateInZone,
  formatShortDate,
  formatStart,
  formatTimeZoneAbbr,
  viewerTimeZone,
} from '@/lib/dates';
import type { MailLocale } from './templates';

function formatLocalDateTime(
  ymd: string,
  timeText: string,
  tz: string,
  locale: MailLocale,
): string {
  const shortDate = formatShortDate(ymd, locale);
  if (locale === 'ja') {
    return `${shortDate} ${timeText} ${tz}`;
  }
  if (locale === 'vi') {
    return `${timeText} ${tz}, ${shortDate}`;
  }
  return `${shortDate}, ${timeText} ${tz}`;
}

export function formatMailDateTime(
  raw: Date | string,
  venueTimeZone: string,
  locale: MailLocale,
): string {
  const date = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(date.getTime())) {
    return typeof raw === 'string' ? raw : '';
  }

  const venueYmd = dateInZone(date, venueTimeZone);
  const start = formatStart(date, venueTimeZone, locale);
  const venueTz = formatTimeZoneAbbr(date, venueTimeZone, locale);
  const primary = formatLocalDateTime(venueYmd, start.local, venueTz, locale);

  if (start.viewer === null) {
    return primary;
  }

  const vZone = viewerTimeZone(locale);
  const viewerYmd = dateInZone(date, vZone);
  const viewerTime = formatStart(date, vZone, locale).local;
  const viewerTz = formatTimeZoneAbbr(date, vZone, locale);
  const secondary = formatLocalDateTime(viewerYmd, viewerTime, viewerTz, locale);

  return locale === 'ja' ? `${primary}（${secondary}）` : `${primary} (${secondary})`;
}
