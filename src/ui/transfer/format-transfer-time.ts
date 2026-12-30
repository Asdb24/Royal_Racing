import type { Locale } from '@/i18n/routing';
import { formatVenueAndViewerDateTime } from '@/lib/timezone-display';

export function formatTransferDateTime(
  value: Date | string,
  venueTimezone: string,
  locale: Locale,
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return formatVenueAndViewerDateTime(date, venueTimezone, locale);
}
