import { describe, expect, it } from 'vitest';
import type { ResaleFilterOptions } from '@/modules/resale';
import {
  buildResaleHref,
  hasRawFilterOrPage,
  parseResaleMarketParams,
} from './resale-market-params';

const OPTIONS: ResaleFilterOptions = {
  raceDays: [
    {
      id: 101,
      slug: 'kyoto-2027-10-02',
      onDate: '2027-10-02',
      venueNameEn: 'Kyoto Racecourse',
      venueNameJa: '京都競馬場',
      raceNameEn: 'Autumn Stakes',
      raceNameJa: 'オータムステークス',
    },
    {
      id: 102,
      slug: 'kyoto-2027-10-03',
      onDate: '2027-10-03',
      venueNameEn: 'Kyoto Racecourse',
      venueNameJa: '京都競馬場',
      raceNameEn: 'Kyoto Sprint',
      raceNameJa: '京都スプリント',
    },
  ],
  stands: [
    { id: 10, raceDayId: 101, code: 'main', kind: 'reserved' },
    { id: 11, raceDayId: 101, code: 'finish', kind: 'reserved' },
    { id: 10, raceDayId: 102, code: 'main', kind: 'reserved' },
    { id: 12, raceDayId: 102, code: 'standing', kind: 'general' },
  ],
};

describe('parseResaleMarketParams defaults and resolution', () => {
  it('defaults to price_asc with no active filters', () => {
    const parsed = parseResaleMarketParams({}, OPTIONS);
    expect(parsed).toEqual({
      raceDayParam: undefined,
      raceDayId: undefined,
      standParam: undefined,
      standId: undefined,
      sort: 'price_asc',
      cursor: undefined,
      hasActiveFilters: false,
      isFilteredView: false,
      unmatchedFilter: false,
    });
  });

  it('resolves race day by slug and numeric id, and stand by id or unambiguous code', () => {
    const bySlug = parseResaleMarketParams(
      { raceDay: 'kyoto-2027-10-02', stand: '11', sort: 'recent' },
      OPTIONS,
    );
    expect(bySlug.raceDayId).toBe(101);
    expect(bySlug.raceDayParam).toBe('kyoto-2027-10-02');
    expect(bySlug.standId).toBe(11);
    expect(bySlug.standParam).toBe('11');
    expect(bySlug.sort).toBe('recent');
    expect(bySlug.hasActiveFilters).toBe(true);
    expect(bySlug.isFilteredView).toBe(true);
    expect(bySlug.unmatchedFilter).toBe(false);

    const byNumericAndCode = parseResaleMarketParams(
      { raceDay: '102', stand: 'standing' },
      OPTIONS,
    );
    expect(byNumericAndCode.raceDayId).toBe(102);
    expect(byNumericAndCode.raceDayParam).toBe('kyoto-2027-10-03');
    expect(byNumericAndCode.standId).toBe(12);
    expect(byNumericAndCode.standParam).toBe('12');
    expect(byNumericAndCode.unmatchedFilter).toBe(false);
  });
});

describe('parseResaleMarketParams edge cases', () => {

  it('marks unmatched filters cleanly so page can show empty filtered state', () => {
    const badDay = parseResaleMarketParams({ raceDay: 'no-such-day' }, OPTIONS);
    expect(badDay.unmatchedFilter).toBe(true);
    expect(badDay.hasActiveFilters).toBe(true);
    expect(badDay.raceDayId).toBeUndefined();

    const wrongStandForDay = parseResaleMarketParams(
      { raceDay: 'kyoto-2027-10-02', stand: '12' },
      OPTIONS,
    );
    expect(wrongStandForDay.raceDayId).toBe(101);
    expect(wrongStandForDay.standId).toBeUndefined();
    expect(wrongStandForDay.unmatchedFilter).toBe(true);
  });

  it('treats a cursor as a page, not as a filter', () => {
    const withCursor = parseResaleMarketParams({ cursor: 'abc123' }, OPTIONS);
    expect(withCursor.cursor).toBe('abc123');
    expect(withCursor.hasActiveFilters).toBe(false);
    expect(withCursor.isFilteredView).toBe(true);
  });
});

describe('hasRawFilterOrPage', () => {
  it('detects filtered, sorted, or paginated query params for noindex metadata', () => {
    expect(hasRawFilterOrPage({})).toBe(false);
    expect(hasRawFilterOrPage({ raceDay: 'kyoto-2027-10-02' })).toBe(true);
    expect(hasRawFilterOrPage({ stand: '10' })).toBe(true);
    expect(hasRawFilterOrPage({ sort: 'recent' })).toBe(true);
    expect(hasRawFilterOrPage({ cursor: 'xyz' })).toBe(true);
    expect(hasRawFilterOrPage({ raceDay: ['   '] })).toBe(false);
  });
});

describe('buildResaleHref', () => {
  it('omits empty values and default sort', () => {
    expect(buildResaleHref({})).toBe('/resale');
    expect(buildResaleHref({ sort: 'price_asc' })).toBe('/resale');
    expect(
      buildResaleHref({
        raceDay: 'kyoto-2027-10-02',
        stand: '11',
        sort: 'recent',
        cursor: 'cur_1',
      }),
    ).toBe('/resale?raceDay=kyoto-2027-10-02&stand=11&sort=recent&cursor=cur_1');
  });
});
