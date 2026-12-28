import type { RaceDayDetail, RaceDayStandPrice } from '@/modules/race-days';

export type RaceDaySaleReason =
  | 'phase3_accounts'
  | 'venue_closed'
  | 'venue_suspended'
  | 'no_stands'
  | 'day_cancelled'
  | 'day_closed'
  | 'day_finished'
  | 'day_draft';

export interface RaceDaySaleState {
  canSell: boolean;
  reason: RaceDaySaleReason;
}

export function resolveRaceDaySaleState(
  day: Pick<RaceDayDetail, 'status' | 'venue' | 'stands'>,
): RaceDaySaleState {
  if (day.venue.status === 'closed') {
    return { canSell: false, reason: 'venue_closed' };
  }
  if (day.venue.status === 'suspended') {
    return { canSell: false, reason: 'venue_suspended' };
  }
  if (day.status === 'cancelled') {
    return { canSell: false, reason: 'day_cancelled' };
  }
  if (day.status === 'finished') {
    return { canSell: false, reason: 'day_finished' };
  }
  if (day.status === 'closed') {
    return { canSell: false, reason: 'day_closed' };
  }
  if (day.status === 'draft') {
    return { canSell: false, reason: 'day_draft' };
  }
  if (day.stands.length === 0) {
    return { canSell: false, reason: 'no_stands' };
  }
  return { canSell: true, reason: 'phase3_accounts' };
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
