import type { Locale } from '@/i18n/routing';
export { formatShortDateRange } from './date-range';

const DAY_MS = 86_400_000;

const VIEWER_ZONES: Record<Locale, string> = {
  en: 'America/New_York',
  ja: 'Asia/Tokyo',
  vi: 'Asia/Ho_Chi_Minh',
};

const INTL_LOCALE: Record<Locale, string> = {
  en: 'en-US',
  ja: 'ja-JP',
  vi: 'vi-VN',
};

interface DateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  dateKey: string;
  timeText: string;
}

export function viewerTimeZone(locale: Locale): string {
  return VIEWER_ZONES[locale];
}

function parseYmdUtc(onDate: string): { year: number; month: number; day: number; ms: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(onDate);
  if (!match) {
    throw new Error(`Invalid date format (expected YYYY-MM-DD): ${onDate}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    throw new Error(`Invalid calendar date: ${onDate}`);
  }
  return { year, month, day, ms };
}

function formatYmdUtc(ms: number): string {
  const d = new Date(ms);
  const y = String(d.getUTCFullYear()).padStart(4, '0');
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function extractParts(at: Date, timeZone: string): DateParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);

  const pick = (type: Intl.DateTimeFormatPartTypes): number => {
    const raw = parts.find((p) => p.type === type)?.value ?? '0';
    return Number(raw);
  };

  const year = pick('year');
  const month = pick('month');
  const day = pick('day');
  const hour = pick('hour');
  const minute = pick('minute');
  const pad = (n: number) => String(n).padStart(2, '0');

  return {
    year,
    month,
    day,
    hour,
    minute,
    dateKey: `${year}-${pad(month)}-${pad(day)}`,
    timeText: `${pad(hour)}:${pad(minute)}`,
  };
}

function formatMonthDay(parts: DateParts, locale: Locale): string {
  if (locale === 'vi') {
    return `${String(parts.day).padStart(2, '0')}/${String(parts.month).padStart(2, '0')}`;
  }
  if (locale === 'ja') {
    return `${parts.month}/${parts.day}`;
  }
  const utcDate = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
  }).format(utcDate);
}

export function formatRaceDate(onDate: string, locale: Locale): string {
  const { year, month, day, ms } = parseYmdUtc(onDate);
  const date = new Date(ms);

  if (locale === 'en') {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    }).format(date);
  }

  if (locale === 'ja') {
    const weekday = new Intl.DateTimeFormat('ja-JP', {
      timeZone: 'UTC',
      weekday: 'short',
    }).format(date);
    return `${year}年${month}月${day}日(${weekday})`;
  }

  const viWeekdays = [
    'Chủ nhật',
    'Thứ hai',
    'Thứ ba',
    'Thứ tư',
    'Thứ năm',
    'Thứ sáu',
    'Thứ bảy',
  ] as const;
  const weekday = viWeekdays[date.getUTCDay()] ?? '';
  const dd = String(day).padStart(2, '0');
  const mm = String(month).padStart(2, '0');
  return `${weekday}, ${dd}/${mm}/${year}`;
}

/** The calendar date at `at` in a time zone, as `YYYY-MM-DD`. */
export function dateInZone(at: Date, timeZone: string): string {
  return extractParts(at, timeZone).dateKey;
}

export function formatShortDate(onDate: string, locale: Locale): string {
  const { year, month, day, ms } = parseYmdUtc(onDate);
  if (locale === 'en') {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(new Date(ms));
  }
  if (locale === 'ja') {
    return `${year}年${month}月${day}日`;
  }
  return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
}

export function formatStart(
  at: Date,
  timezone: string,
  locale: Locale,
): { local: string; viewer: string | null } {
  const localParts = extractParts(at, timezone);
  const viewerParts = extractParts(at, viewerTimeZone(locale));

  if (
    localParts.dateKey === viewerParts.dateKey &&
    localParts.timeText === viewerParts.timeText
  ) {
    return { local: localParts.timeText, viewer: null };
  }

  const viewer =
    localParts.dateKey === viewerParts.dateKey
      ? viewerParts.timeText
      : `${viewerParts.timeText}, ${formatMonthDay(viewerParts, locale)}`;

  return { local: localParts.timeText, viewer };
}

export function formatTimeZoneAbbr(
  at: Date,
  timezone: string,
  locale: Locale,
): string {
  const parts = new Intl.DateTimeFormat(INTL_LOCALE[locale], {
    timeZone: timezone,
    timeZoneName: 'short',
  }).formatToParts(at);
  return parts.find((p) => p.type === 'timeZoneName')?.value ?? timezone;
}

function isoWeekInfo(ms: number): { isoYear: number; week: number; isoWeekday: number } {
  const d = new Date(ms);
  const isoWeekday = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
  const thursdayMs = ms + (4 - isoWeekday) * DAY_MS;
  const isoYear = new Date(thursdayMs).getUTCFullYear();
  const jan4Ms = Date.UTC(isoYear, 0, 4);
  const jan4Weekday = new Date(jan4Ms).getUTCDay() === 0 ? 7 : new Date(jan4Ms).getUTCDay();
  const week1MondayMs = jan4Ms - (jan4Weekday - 1) * DAY_MS;
  const week = Math.floor((thursdayMs - week1MondayMs) / (7 * DAY_MS)) + 1;
  return { isoYear, week, isoWeekday };
}

function isoWeeksInYear(year: number): number {
  const dec28Ms = Date.UTC(year, 11, 28);
  return isoWeekInfo(dec28Ms).week;
}

export function sameIsoWeekday(onDate: string, toYear: number): string {
  const { ms } = parseYmdUtc(onDate);
  const { week, isoWeekday } = isoWeekInfo(ms);
  const clampedWeek = Math.min(week, isoWeeksInYear(toYear));
  const jan4Ms = Date.UTC(toYear, 0, 4);
  const jan4Weekday = new Date(jan4Ms).getUTCDay() === 0 ? 7 : new Date(jan4Ms).getUTCDay();
  const week1MondayMs = jan4Ms - (jan4Weekday - 1) * DAY_MS;
  const targetMs = week1MondayMs + (clampedWeek - 1) * 7 * DAY_MS + (isoWeekday - 1) * DAY_MS;
  return formatYmdUtc(targetMs);
}

export function formatMonthHeading(yearMonth: string, locale: Locale): string {
  const match = /^(\d{4})-(\d{2})$/.exec(yearMonth);
  if (!match) {
    throw new Error(`Invalid year-month format (expected YYYY-MM): ${yearMonth}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) {
    throw new Error(`Invalid month value: ${yearMonth}`);
  }
  if (locale === 'ja') {
    return `${year}年${month}月`;
  }
  if (locale === 'vi') {
    return `Tháng ${month}, ${year}`;
  }
  const utcDate = new Date(Date.UTC(year, month - 1, 1));
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'long',
    year: 'numeric',
  }).format(utcDate);
}

export function daysUntilRaceDay(
  onDate: string,
  venueTimezone: string,
  now: Date,
): number {
  const { ms: targetMs } = parseYmdUtc(onDate);
  const todayInVenue = extractParts(now, venueTimezone).dateKey;
  const { ms: todayMs } = parseYmdUtc(todayInVenue);
  return Math.round((targetMs - todayMs) / DAY_MS);
}
