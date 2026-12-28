import { describe, expect, it } from 'vitest';
import type { RaceDayDetail, RaceDayStandPrice } from '@/modules/race-days';
import { lowestStandPrice, resolveRaceDaySaleState } from './sale-state';

const sampleStand = (priceMinor: number, currency: 'USD' | 'JPY' = 'USD'): RaceDayStandPrice => ({
  standId: 1,
  code: 'main',
  kind: 'reserved',
  capacity: 180,
  covered: true,
  trackView: 'main',
  priceMinor,
  currency,
});

function baseDay(overrides?: Partial<RaceDayDetail>): Pick<RaceDayDetail, 'status' | 'venue' | 'stands'> {
  return {
    status: 'on_sale',
    venue: {
      id: 1,
      slug: 'tokyo',
      nameEn: 'Tokyo',
      nameJa: '東京',
      country: 'JP',
      region: 'Tokyo',
      timezone: 'Asia/Tokyo',
      lat: 35.66,
      lng: 139.48,
      surface: ['turf', 'dirt'],
      direction: 'left',
      discipline: 'gallop',
      organiser: 'JRA',
      status: 'active',
      circumferenceM: 2083,
    },
    stands: [sampleStand(12000, 'JPY'), sampleStand(2000, 'JPY')],
    ...overrides,
  };
}

describe('sale-state', () => {
  it('shows customer-facing coming_soon state with reference prices while online ticketing is off', () => {
    expect(resolveRaceDaySaleState(baseDay())).toEqual({
      canBuyNow: false,
      showReferencePrices: true,
      reason: 'coming_soon',
      listStatusBadge: null,
    });
  });

  it('explains why a race day is unavailable when venue or day is closed, suspended, cancelled, finished, or missing stands', () => {
    expect(resolveRaceDaySaleState(baseDay({ venue: { ...baseDay().venue, status: 'closed' } }))).toEqual({
      canBuyNow: false,
      showReferencePrices: false,
      reason: 'venue_closed',
      listStatusBadge: 'unavailable',
    });
    expect(resolveRaceDaySaleState(baseDay({ venue: { ...baseDay().venue, status: 'suspended' } }))).toEqual({
      canBuyNow: false,
      showReferencePrices: false,
      reason: 'venue_suspended',
      listStatusBadge: 'unavailable',
    });
    expect(resolveRaceDaySaleState(baseDay({ status: 'cancelled' }))).toEqual({
      canBuyNow: false,
      showReferencePrices: false,
      reason: 'day_cancelled',
      listStatusBadge: 'cancelled',
    });
    expect(resolveRaceDaySaleState(baseDay({ status: 'closed' }))).toEqual({
      canBuyNow: false,
      showReferencePrices: false,
      reason: 'day_closed',
      listStatusBadge: 'closed',
    });
    expect(resolveRaceDaySaleState(baseDay({ status: 'finished' }))).toEqual({
      canBuyNow: false,
      showReferencePrices: false,
      reason: 'day_finished',
      listStatusBadge: 'finished',
    });
    expect(resolveRaceDaySaleState(baseDay({ stands: [] }))).toEqual({
      canBuyNow: false,
      showReferencePrices: false,
      reason: 'no_stands',
      listStatusBadge: 'unavailable',
    });
    expect(resolveRaceDaySaleState(baseDay({ status: 'postponed' as RaceDayDetail['status'] }))).toEqual({
      canBuyNow: false,
      showReferencePrices: false,
      reason: 'day_closed',
      listStatusBadge: 'unavailable',
    });
  });
});

describe('sale-state dates and prices', () => {
  it('treats past race dates as finished even when stored status is on_sale', () => {
    expect(
      resolveRaceDaySaleState({
        status: 'on_sale',
        venueStatus: 'active',
        standCount: 4,
        onDate: '2026-01-01',
        timezone: 'Asia/Tokyo',
        now: new Date('2027-01-01T00:00:00Z'),
      }),
    ).toEqual({
      canBuyNow: false,
      showReferencePrices: false,
      reason: 'day_finished',
      listStatusBadge: 'finished',
    });
  });

  it('returns the lowest stand price or null when no stands exist', () => {
    expect(lowestStandPrice([sampleStand(12000), sampleStand(2500), sampleStand(4500)])).toEqual({
      priceMinor: 2500,
      currency: 'USD',
    });
    expect(lowestStandPrice([])).toBeNull();
  });
});
