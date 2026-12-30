import { daysUntilRaceDay } from '@/lib/dates';
import type { RaceDayDetail, RaceDayStandPrice } from '@/modules/race-days';

export type RaceDaySaleReason =
  | 'on_sale'
  | 'venue_closed'
  | 'venue_suspended'
  | 'no_stands'
  | 'day_cancelled'
  | 'day_closed'
  | 'day_finished'
  | 'day_draft'
  | 'sales_cutoff'
  | 'sold_out'
  | 'ballot_only';

export type RaceDayListStatusBadge = 'cancelled' | 'closed' | 'finished' | 'unavailable' | null;

export interface RaceDaySaleState {
  canBuyNow: boolean;
  showReferencePrices: boolean;
  reason: RaceDaySaleReason;
  listStatusBadge: RaceDayListStatusBadge;
}

export interface RaceDaySaleInput {
  status: RaceDayDetail['status'] | 'ballot_only';
  firstRaceAt?: Date;
  venueStatus?: RaceDayDetail['venue']['status'];
  standCount?: number;
  onDate?: string;
  timezone?: string;
}

export interface RaceDaySaleContext {
  now?: Date;
  salesCloseMinutes?: number;
  availableSeats?: number;
}

function closedState(
  reason: Exclude<RaceDaySaleReason, 'on_sale'>,
  showReferencePrices: boolean,
  listStatusBadge: Exclude<RaceDayListStatusBadge, null>,
): RaceDaySaleState {
  return {
    canBuyNow: false,
    showReferencePrices,
    reason,
    listStatusBadge,
  };
}

export function resolveRaceDaySaleState(
  day: RaceDaySaleInput | (Pick<RaceDayDetail, 'status' | 'firstRaceAt' | 'venue' | 'stands'> & { onDate?: string }),
  context?: RaceDaySaleContext,
): RaceDaySaleState {
  const venueStatus = 'venue' in day ? day.venue.status : (day.venueStatus ?? 'active');
  const standCount = 'stands' in day ? day.stands.length : (day.standCount ?? 1);
  const timezone = 'venue' in day ? day.venue.timezone : (day.timezone ?? 'UTC');

  if (venueStatus === 'closed') return closedState('venue_closed', false, 'unavailable');
  if (venueStatus === 'suspended') return closedState('venue_suspended', false, 'unavailable');
  if (day.status === 'cancelled') return closedState('day_cancelled', false, 'cancelled');
  if (day.status === 'finished') return closedState('day_finished', false, 'finished');
  if (day.onDate && context?.now && daysUntilRaceDay(day.onDate, timezone, context.now) < 0) {
    return closedState('day_finished', false, 'finished');
  }
  if (day.status === 'closed') return closedState('day_closed', false, 'closed');
  if (day.status === 'draft') return closedState('day_draft', false, 'unavailable');
  if (day.status === 'ballot_only') return closedState('ballot_only', true, 'closed');
  if (day.status !== 'on_sale') return closedState('day_closed', false, 'unavailable');
  if (standCount === 0) return closedState('no_stands', false, 'unavailable');

  if (
    day.firstRaceAt &&
    context?.now &&
    context.salesCloseMinutes !== undefined
  ) {
    const cutoffMs = day.firstRaceAt.getTime() - context.salesCloseMinutes * 60_000;
    if (cutoffMs <= context.now.getTime()) {
      return closedState('sales_cutoff', true, 'closed');
    }
  }

  if (context?.availableSeats !== undefined && context.availableSeats <= 0) {
    return closedState('sold_out', true, 'closed');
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
