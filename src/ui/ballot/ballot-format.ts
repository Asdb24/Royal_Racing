import type { Locale } from '@/i18n/routing';
import { formatRemainingParts } from '@/lib/ballot-datetime';
import { formatVenueAndViewerDateTime } from '@/lib/timezone-display';
import { formatOperationalDateTime } from '@/ui/admin/format-operational-time';

export function formatBallotDateTime(
  date: Date | string,
  locale: Locale,
  venueTimezone?: string,
): string {
  const parsed = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(parsed.getTime())) return '-';
  if (venueTimezone) {
    return formatVenueAndViewerDateTime(parsed, venueTimezone, locale);
  }
  return formatOperationalDateTime(parsed, locale);
}

export function formatBallotTimeLeft(
  expiresAt: Date | string,
  now: Date,
  t: (key: 'timeLeftDaysHours' | 'timeLeftHoursMinutes' | 'timeLeftMinutes', values: Record<string, number>) => string,
): string | null {
  const parsed = expiresAt instanceof Date ? expiresAt : new Date(expiresAt);
  const parts = formatRemainingParts(parsed, now);
  if (parts.expired) return null;
  if (parts.days > 0) return t('timeLeftDaysHours', { days: parts.days, hours: parts.hours });
  if (parts.hours > 0) return t('timeLeftHoursMinutes', { hours: parts.hours, minutes: parts.minutes });
  return t('timeLeftMinutes', { minutes: parts.minutes });
}

export function shortenHash(hash: string, prefix = 12): string {
  if (hash.length <= prefix + 4) return hash;
  return `${hash.slice(0, prefix)}...`;
}
