import type { Locale } from '@/i18n/routing';
import { formatStart } from '@/lib/dates';
import type { StandCode } from '@/lib/stand-names';
import { formatReadableTimeZoneAbbr, formatViewerTimeWithZone } from '@/lib/timezone-display';
import type { ResaleFilterOptions, ResaleListingStatus } from '@/modules/resale';

export type ResaleBlockReason =
  | 'sold'
  | 'sales_closed'
  | 'demo_mismatch'
  | 'demo_reset'
  | 'own_ticket'
  | 'viewer_holding'
  | 'held_by_other'
  | 'signed_out'
  | 'unverified'
  | 'daily_limit'
  | 'ready';

export interface ResaleBlockInput {
  status: ResaleListingStatus;
  holdExpiresAtIso: string | null;
  nowIso: string;
  salesOpen: boolean;
  viewerSignedIn: boolean;
  viewerEmailVerified: boolean;
  viewerIsDemo: boolean;
  listingIsDemo: boolean;
  demoResetInProgress: boolean;
  isOwnListing: boolean;
  viewerHoldingThis: boolean;
  atDailyLimit: boolean;
}

export function resolveResaleBlockReason(input: ResaleBlockInput): ResaleBlockReason {
  if (input.status === 'sold') return 'sold';
  if (!input.salesOpen || input.status === 'expired') return 'sales_closed';
  if (input.viewerSignedIn && input.viewerIsDemo !== input.listingIsDemo) return 'demo_mismatch';
  if (input.demoResetInProgress) return 'demo_reset';
  if (input.isOwnListing) return 'own_ticket';
  if (input.viewerHoldingThis) return 'viewer_holding';
  const heldActive =
    input.status === 'held' &&
    input.holdExpiresAtIso !== null &&
    Date.parse(input.holdExpiresAtIso) > Date.parse(input.nowIso);
  if (heldActive) return 'held_by_other';
  if (!input.viewerSignedIn) return 'signed_out';
  if (!input.viewerEmailVerified) return 'unverified';
  if (input.atDailyLimit) return 'daily_limit';
  return 'ready';
}

export function buildStandFilterOptions(
  filterOptions: ResaleFilterOptions,
  selectedRaceDayId: number | undefined,
  locale: Locale,
  labelStand: (code: StandCode) => string,
): Array<{ value: string; label: string }> {
  const dayById = new Map(filterOptions.raceDays.map((d) => [d.id, d]));
  const scoped = selectedRaceDayId === undefined
    ? filterOptions.stands
    : filterOptions.stands.filter((s) => s.raceDayId === selectedRaceDayId);

  const uniqueStands = new Map<number, { id: number; code: StandCode; venueName: string }>();
  for (const s of scoped) {
    if (uniqueStands.has(s.id)) continue;
    const day = dayById.get(s.raceDayId);
    const venueName = day
      ? locale === 'ja' && day.venueNameJa
        ? day.venueNameJa
        : day.venueNameEn
      : '';
    uniqueStands.set(s.id, { id: s.id, code: s.code, venueName });
  }

  const codeCounts = new Map<StandCode, number>();
  for (const entry of uniqueStands.values()) {
    codeCounts.set(entry.code, (codeCounts.get(entry.code) ?? 0) + 1);
  }

  return [...uniqueStands.values()].map((entry) => {
    const base = labelStand(entry.code);
    const needsVenue = selectedRaceDayId === undefined && (codeCounts.get(entry.code) ?? 0) > 1 && entry.venueName;
    return {
      value: String(entry.id),
      label: needsVenue ? `${base} (${entry.venueName})` : base,
    };
  });
}

export function formatRefundWindow(
  hours: number,
  formatDays: (days: number) => string,
  formatHours: (hours: number) => string,
): string {
  if (hours >= 72 && hours % 24 === 0) return formatDays(hours / 24);
  return formatHours(hours);
}

export function formatLocalAndViewerTime(
  atIso: string,
  venueTimezone: string,
  locale: Locale,
): { local: string; tz: string; viewer: string | null } {
  const at = new Date(atIso);
  const start = formatStart(at, venueTimezone, locale);
  const tz = formatReadableTimeZoneAbbr(at, venueTimezone, locale);
  return {
    local: start.local,
    tz,
    viewer: start.viewer ? formatViewerTimeWithZone(at, locale, start.viewer) : null,
  };
}
