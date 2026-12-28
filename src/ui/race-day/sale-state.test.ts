import { describe, expect, it } from 'vitest';
import type { RaceDayDetail, RaceDayStandPrice } from '@/modules/race-days';
import { lowestStandPrice, resolveRaceDaySaleState } from './sale-state';

const sampleStand = (priceMinor: number, currency: 'USD' | 'JPY' = 'USD'): RaceDayStandPrice => ({
  standId: 1,
  code: 'main',
  kind: 'reserved',
  capacity: 180,
  covered: true,
  trackView: 'Straight',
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
  it('allows upcoming phase-3 sales for active on-sale race days with stands', () => {
    expect(resolveRaceDaySaleState(baseDay())).toEqual({
      canSell: true,
      reason: 'phase3_accounts',
    });
  });

  it('explains why a race day is not on sale when venue or day is closed, suspended, cancelled, or missing stands', () => {
    expect(resolveRaceDaySaleState(baseDay({ venue: { ...baseDay().venue, status: 'closed' } }))).toEqual({
      canSell: false,
      reason: 'venue_closed',
    });
    expect(resolveRaceDaySaleState(baseDay({ venue: { ...baseDay().venue, status: 'suspended' } }))).toEqual({
      canSell: false,
      reason: 'venue_suspended',
    });
    expect(resolveRaceDaySaleState(baseDay({ status: 'cancelled' }))).toEqual({
      canSell: false,
      reason: 'day_cancelled',
    });
    expect(resolveRaceDaySaleState(baseDay({ status: 'finished' }))).toEqual({
      canSell: false,
      reason: 'day_finished',
    });
    expect(resolveRaceDaySaleState(baseDay({ stands: [] }))).toEqual({
      canSell: false,
      reason: 'no_stands',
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
