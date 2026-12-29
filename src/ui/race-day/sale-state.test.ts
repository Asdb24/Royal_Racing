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

function baseDay(
  overrides?: Partial<RaceDayDetail>,
): Pick<RaceDayDetail, 'status' | 'firstRaceAt' | 'venue' | 'stands'> {
  return {
    status: 'on_sale',
    firstRaceAt: new Date('2027-05-30T06:00:00Z'),
    venue: {
      id: 1, slug: 'tokyo', nameEn: 'Tokyo', nameJa: '東京', country: 'JP', region: 'Tokyo',
      timezone: 'Asia/Tokyo', lat: 35.66, lng: 139.48, surface: ['turf', 'dirt'],
      direction: 'left', discipline: 'gallop', organiser: 'JRA', status: 'active', circumferenceM: 2083,
    },
    stands: [sampleStand(12000, 'JPY'), sampleStand(2000, 'JPY')],
    ...overrides,
  };
}

describe('sale-state open and cutoff rules', () => {
  it('returns on_sale when active, open, before cutoff, and seats remain', () => {
    const firstRaceAt = new Date('2027-05-30T06:00:00Z');
    expect(resolveRaceDaySaleState(baseDay({ firstRaceAt }), {
      now: new Date('2027-05-30T04:59:59Z'), salesCloseMinutes: 60, availableSeats: 10,
    })).toEqual({ canBuyNow: true, showReferencePrices: true, reason: 'on_sale', listStatusBadge: null });
  });

  it('closes sales exactly at salesCloseMinutes before firstRaceAt', () => {
    const firstRaceAt = new Date('2027-05-30T06:00:00Z');
    expect(resolveRaceDaySaleState(baseDay({ firstRaceAt }), {
      now: new Date('2027-05-30T05:00:00Z'), salesCloseMinutes: 60, availableSeats: 10,
    })).toEqual({ canBuyNow: false, showReferencePrices: true, reason: 'sales_cutoff', listStatusBadge: 'closed' });
    expect(resolveRaceDaySaleState(baseDay({ firstRaceAt }), {
      now: new Date('2027-05-30T05:15:00Z'), salesCloseMinutes: 45, availableSeats: 10,
    }).reason).toBe('sales_cutoff');
    expect(resolveRaceDaySaleState(baseDay({ firstRaceAt }), {
      now: new Date('2027-05-30T05:14:59Z'), salesCloseMinutes: 45, availableSeats: 10,
    }).canBuyNow).toBe(true);
  });

  it('returns sold_out when availableSeats is 0 and on_sale when context is omitted', () => {
    expect(resolveRaceDaySaleState(baseDay(), {
      now: new Date('2027-05-01T00:00:00Z'), salesCloseMinutes: 60, availableSeats: 0,
    })).toEqual({ canBuyNow: false, showReferencePrices: true, reason: 'sold_out', listStatusBadge: 'closed' });
    expect(resolveRaceDaySaleState(baseDay())).toEqual({
      canBuyNow: true, showReferencePrices: true, reason: 'on_sale', listStatusBadge: null,
    });
    expect(resolveRaceDaySaleState(baseDay({ status: 'postponed' as RaceDayDetail['status'] }))).toEqual({
      canBuyNow: false,
      showReferencePrices: false,
      reason: 'day_closed',
      listStatusBadge: 'unavailable',
    });
  });
});

describe('sale-state unavailable reasons and lowest price', () => {
  it('explains venue and race-day unavailable states', () => {
    expect(resolveRaceDaySaleState(baseDay({ venue: { ...baseDay().venue, status: 'closed' } })).reason).toBe('venue_closed');
    expect(resolveRaceDaySaleState(baseDay({ venue: { ...baseDay().venue, status: 'suspended' } })).reason).toBe('venue_suspended');
    expect(resolveRaceDaySaleState(baseDay({ status: 'cancelled' })).listStatusBadge).toBe('cancelled');
    expect(resolveRaceDaySaleState(baseDay({ status: 'closed' })).listStatusBadge).toBe('closed');
    expect(resolveRaceDaySaleState(baseDay({ status: 'finished' })).listStatusBadge).toBe('finished');
    expect(resolveRaceDaySaleState(baseDay({ status: 'draft' })).reason).toBe('day_draft');
    expect(resolveRaceDaySaleState(baseDay({ stands: [] })).reason).toBe('no_stands');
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
      }, { now: new Date('2027-01-01T00:00:00Z') }),
    ).toEqual({
      canBuyNow: false,
      showReferencePrices: false,
      reason: 'day_finished',
      listStatusBadge: 'finished',
    });
  });

  it('returns the lowest stand price or null when empty', () => {
    expect(lowestStandPrice([sampleStand(12000), sampleStand(2500), sampleStand(4500)])).toEqual({
      priceMinor: 2500, currency: 'USD',
    });
    expect(lowestStandPrice([])).toBeNull();
  });
});
