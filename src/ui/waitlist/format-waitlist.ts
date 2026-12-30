import type { Locale } from '@/i18n/routing';
import { formatVenueAndViewerClock } from '@/lib/timezone-display';
import { formatLabel, type WaitlistMessages } from './labels';
import type { WaitlistEntryDetail } from './types';

export function formatWaitlistSeats(
  entry: Pick<WaitlistEntryDetail, 'standKind' | 'quantity' | 'heldSeats'>,
  labels: WaitlistMessages,
): string {
  if (entry.standKind === 'general') {
    return formatLabel(labels.offer.standingSeats, { count: entry.quantity });
  }
  if (entry.heldSeats.length === 0) {
    return formatLabel(labels.waitingSummary, { quantity: entry.quantity });
  }
  return entry.heldSeats
    .map((seat) => `${seat.row}${seat.number}`)
    .join(', ');
}

export function formatWaitlistDeadline(
  iso: string,
  venueTimezone: string,
  locale: Locale,
): { venueTime: string; viewerTime: string | null } {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return { venueTime: '', viewerTime: null };
  }
  return formatVenueAndViewerClock(date, venueTimezone, locale);
}

export function mapWaitlistErrorMessage(
  code: string,
  labels: WaitlistMessages,
  opts?: { limit?: number; have?: number; isDemo?: boolean },
): string {
  if (code === 'NOT_FOUND' && opts?.isDemo) {
    return labels.demoResetMissing;
  }
  if (code === 'LIMIT_EXCEEDED') {
    return formatLabel(labels.error.LIMIT_EXCEEDED, {
      limit: opts?.limit ?? 6,
      have: opts?.have ?? 0,
    });
  }
  const table = labels.error as Record<string, string | undefined>;
  return table[code] ?? labels.error.NOT_FOUND;
}

export function isOfferActionable(entry: WaitlistEntryDetail, nowMs: number): boolean {
  if (entry.status !== 'offered') return false;
  if (entry.raceDayStatus === 'cancelled' || entry.salesClosed) return false;
  if (!entry.offerExpiresAtIso) return false;
  return Date.parse(entry.offerExpiresAtIso) > nowMs;
}
