import type { Locale } from '@/i18n/routing';
import { dateInZone, formatShortDate, formatStart } from '@/lib/dates';

const INTL_LOCALE: Record<Locale, string> = {
  en: 'en-US',
  ja: 'ja-JP',
  vi: 'vi-VN',
};

const STANDARD_ABBR_BY_ZONE_AND_OFFSET: Record<string, Record<string, string>> = {
  'Asia/Tokyo': { 'GMT+9': 'JST', JST: 'JST' },
  'America/New_York': { 'GMT-4': 'EDT', 'GMT-5': 'EST' },
  'America/Detroit': { 'GMT-4': 'EDT', 'GMT-5': 'EST' },
  'America/Indiana/Indianapolis': { 'GMT-4': 'EDT', 'GMT-5': 'EST' },
  'America/Kentucky/Louisville': { 'GMT-4': 'EDT', 'GMT-5': 'EST' },
  'America/Chicago': { 'GMT-5': 'CDT', 'GMT-6': 'CST' },
  'America/Denver': { 'GMT-6': 'MDT', 'GMT-7': 'MST' },
  'America/Boise': { 'GMT-6': 'MDT', 'GMT-7': 'MST' },
  'America/Phoenix': { 'GMT-7': 'MST' },
  'America/Los_Angeles': { 'GMT-7': 'PDT', 'GMT-8': 'PST' },
};

function readPart(
  at: Date,
  timezone: string,
  intlLocale: string,
  timeZoneName: 'short' | 'longGeneric',
): string | null {
  try {
    const parts = new Intl.DateTimeFormat(intlLocale, {
      timeZone: timezone,
      timeZoneName,
    }).formatToParts(at);
    return parts.find((p) => p.type === 'timeZoneName')?.value ?? null;
  } catch {
    return null;
  }
}

export function formatReadableTimeZoneAbbr(
  at: Date,
  timezone: string,
  locale: Locale,
): string {
  const shortLocalized = readPart(at, timezone, INTL_LOCALE[locale], 'short');
  const shortEn = locale === 'en' ? shortLocalized : readPart(at, timezone, 'en-US', 'short');
  const mapped = shortEn ? STANDARD_ABBR_BY_ZONE_AND_OFFSET[timezone]?.[shortEn] : undefined;
  if (mapped) return mapped;
  if (shortLocalized && !shortLocalized.startsWith('GMT')) return shortLocalized;
  if (shortEn && !shortEn.startsWith('GMT')) return shortEn;
  return shortLocalized ?? shortEn ?? timezone;
}

export function formatTimeZoneDisplay(
  at: Date,
  timezone: string,
  locale: Locale,
): string {
  const genericName = readPart(at, timezone, INTL_LOCALE[locale], 'longGeneric') ?? timezone;
  const abbr = formatReadableTimeZoneAbbr(at, timezone, locale);
  if (genericName === abbr || genericName.includes(abbr)) {
    return genericName;
  }
  if (locale === 'ja') {
    return `${genericName}（${abbr}）`;
  }
  return `${genericName} (${abbr})`;
}

export function formatViewerTimeWithZone(
  at: Date,
  locale: Locale,
  viewerTime: string,
): string {
  if (locale !== 'en') return viewerTime;
  const abbr = formatReadableTimeZoneAbbr(at, 'America/New_York', 'en');
  if (viewerTime.includes(abbr)) return viewerTime;
  return `${viewerTime} ${abbr}`;
}

export function formatViewerTimeLabel(locale: Locale, viewerTime: string): string {
  if (locale === 'ja') return `日本時間：${viewerTime}`;
  if (locale === 'vi') return `Giờ Việt Nam: ${viewerTime}`;
  return `New York time: ${viewerTime}`;
}

export function formatVenueAndViewerClock(
  at: Date,
  venueTimezone: string,
  locale: Locale,
): { venueTime: string; viewerTime: string | null } {
  const start = formatStart(at, venueTimezone, locale);
  const abbr = formatReadableTimeZoneAbbr(at, venueTimezone, locale);
  return {
    venueTime: `${start.local} ${abbr}`,
    viewerTime: start.viewer !== null ? formatViewerTimeWithZone(at, locale, start.viewer) : null,
  };
}

export function formatVenueAndViewerDateTime(
  at: Date,
  venueTimezone: string,
  locale: Locale,
): string {
  const dateKey = dateInZone(at, venueTimezone);
  const shortDate = formatShortDate(dateKey, locale);
  const start = formatStart(at, venueTimezone, locale);
  const abbr = formatReadableTimeZoneAbbr(at, venueTimezone, locale);
  const venueText =
    locale === 'ja'
      ? `${shortDate} ${start.local} ${abbr}`
      : `${shortDate}, ${start.local} ${abbr}`;
  if (start.viewer === null) return venueText;
  const viewerText = formatViewerTimeWithZone(at, locale, start.viewer);
  return `${venueText} · ${formatViewerTimeLabel(locale, viewerText)}`;
}
