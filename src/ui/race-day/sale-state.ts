import { daysUntilRaceDay } from '@/lib/dates';
import type { RaceDayDetail, RaceDayStandPrice } from '@/modules/race-days';

/**
 * Single switch controlling whether live ticket checkout is open in this release.
 * Flip to true once checkout and seat selection are enabled.
 */
export const ONLINE_TICKETING_ENABLED = false;

export type RaceDaySaleReason =
  | 'coming_soon'
  | 'on_sale'
  | 'venue_closed'
  | 'venue_suspended'
  | 'no_stands'
  | 'day_cancelled'
  | 'day_closed'
  | 'day_finished'
  | 'day_draft';

export type RaceDayListStatusBadge = 'cancelled' | 'closed' | 'finished' | 'unavailable' | null;

export interface RaceDaySaleState {
  canBuyNow: boolean;
  showReferencePrices: boolean;
  reason: RaceDaySaleReason;
  listStatusBadge: RaceDayListStatusBadge;
}

export interface RaceDaySaleInput {
  status: RaceDayDetail['status'];
  venueStatus?: RaceDayDetail['venue']['status'];
  standCount?: number;
  onDate?: string;
  timezone?: string;
  now?: Date;
}

export function resolveRaceDaySaleState(
  day: RaceDaySaleInput | (Pick<RaceDayDetail, 'status' | 'venue' | 'stands'> & { onDate?: string; now?: Date }),
): RaceDaySaleState {
  const venueStatus = 'venue' in day ? day.venue.status : (day.venueStatus ?? 'active');
  const standCount = 'stands' in day ? day.stands.length : (day.standCount ?? 1);
  const timezone = 'venue' in day ? day.venue.timezone : (day.timezone ?? 'UTC');

  if (venueStatus === 'closed') {
    return { canBuyNow: false, showReferencePrices: false, reason: 'venue_closed', listStatusBadge: 'unavailable' };
  }
  if (venueStatus === 'suspended') {
    return { canBuyNow: false, showReferencePrices: false, reason: 'venue_suspended', listStatusBadge: 'unavailable' };
  }
  if (day.status === 'cancelled') {
    return { canBuyNow: false, showReferencePrices: false, reason: 'day_cancelled', listStatusBadge: 'cancelled' };
  }
  if (day.status === 'finished') {
    return { canBuyNow: false, showReferencePrices: false, reason: 'day_finished', listStatusBadge: 'finished' };
  }
  if (day.onDate && day.now && daysUntilRaceDay(day.onDate, timezone, day.now) < 0) {
    return { canBuyNow: false, showReferencePrices: false, reason: 'day_finished', listStatusBadge: 'finished' };
  }
  if (day.status === 'closed') {
    return { canBuyNow: false, showReferencePrices: false, reason: 'day_closed', listStatusBadge: 'closed' };
  }
  if (day.status === 'draft') {
    return { canBuyNow: false, showReferencePrices: false, reason: 'day_draft', listStatusBadge: 'unavailable' };
  }
  if (day.status !== 'on_sale') {
    return { canBuyNow: false, showReferencePrices: false, reason: 'day_closed', listStatusBadge: 'unavailable' };
  }
  if (standCount === 0) {
    return { canBuyNow: false, showReferencePrices: false, reason: 'no_stands', listStatusBadge: 'unavailable' };
  }
  if (!ONLINE_TICKETING_ENABLED) {
    return { canBuyNow: false, showReferencePrices: true, reason: 'coming_soon', listStatusBadge: null };
  }
  return { canBuyNow: true, showReferencePrices: true, reason: 'on_sale', listStatusBadge: null };
}

export function lowestStandPrice(
  stands: readonly RaceDayStandPrice[],
): { priceMinor: number; currency: 'USD' | 'JPY' } | null {
  if (stands.length === 0) return null;
  let best = stands[0]!;
  for (const stand of stands) {
    if (stand.priceMinor < best.priceMinor) {
      best = stand;
    }
  }
  return { priceMinor: best.priceMinor, currency: best.currency };
}
