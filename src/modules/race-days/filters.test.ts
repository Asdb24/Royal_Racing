import { describe, expect, it } from 'vitest';
import { parseSeasonFilters } from './filters';

describe('parseSeasonFilters', () => {
  it('ignores invalid parameters and defaults page to 1', () => {
    expect(
      parseSeasonFilters({ month: '13', page: '-1', country: 'XX', grade: 'G9', surface: 'sand' }),
    ).toEqual({ page: 1, when: 'upcoming' });
    expect(parseSeasonFilters({ month: '0', page: '0' })).toEqual({ page: 1, when: 'upcoming' });
    expect(parseSeasonFilters({ month: 'abc', page: '1.5' })).toEqual({ page: 1, when: 'upcoming' });
  });

  it('uses the first element of array params and trims q', () => {
    expect(parseSeasonFilters({ month: ['5', '6'], q: '  Yushun ' })).toEqual({
      month: 5,
      q: 'Yushun',
      page: 1,
      when: 'upcoming',
    });
  });

  it('accepts all valid filter fields', () => {
    expect(
      parseSeasonFilters({
        country: 'JP',
        region: ' Tokyo ',
        month: '12',
        grade: 'G1',
        surface: 'turf',
        q: 'Arima',
        page: '3',
      }),
    ).toEqual({
      country: 'JP',
      region: 'Tokyo',
      month: 12,
      grade: 'G1',
      surface: 'turf',
      q: 'Arima',
      page: 3,
      when: 'upcoming',
    });
    expect(parseSeasonFilters({ surface: 'synthetic' })).toEqual({
      surface: 'synthetic',
      page: 1,
      when: 'upcoming',
    });
  });
});
