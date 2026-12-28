import { describe, expect, it } from 'vitest';
import {
  ALL_CONTENT_CACHE_TAGS,
  CONTENT_CACHE_TAGS,
  resolveImportCacheTags,
  reviveDates,
} from './cache-tags';

describe('content cache tags', () => {
  it('defines races, venues, and horses tags', () => {
    expect(CONTENT_CACHE_TAGS).toEqual({
      races: 'races',
      venues: 'venues',
      horses: 'horses',
    });
    expect(ALL_CONTENT_CACHE_TAGS).toEqual(['races', 'venues', 'horses']);
  });

  it('maps imported CSV files to the affected cache tags', () => {
    expect(resolveImportCacheTags([{ file: 'seasons/2027/jra-graded.csv' }])).toEqual(['races']);
    expect(resolveImportCacheTags([{ file: 'venues.csv' }])).toEqual(['venues']);
    expect(resolveImportCacheTags([{ file: 'venue-events/tokyo.csv' }])).toEqual(['venues']);
    expect(resolveImportCacheTags([{ file: 'horses.csv' }])).toEqual(['horses']);
    expect(resolveImportCacheTags([{ file: 'horse-titles.csv' }])).toEqual(['horses']);
    expect(resolveImportCacheTags([{ file: 'jockeys.csv' }])).toEqual(['horses']);
    expect(resolveImportCacheTags([{ file: 'horse-jockeys.csv' }])).toEqual(['horses']);
  });

  it('deduplicates multiple tags and falls back to all tags for empty or unknown input', () => {
    expect(
      resolveImportCacheTags([
        { file: 'seasons/2027/jra-graded.csv' },
        { file: 'seasons/2027/jra-listed.csv' },
        { file: 'venues.csv' },
      ]),
    ).toEqual(['races', 'venues']);
    expect(resolveImportCacheTags([])).toEqual(['races', 'venues', 'horses']);
    expect(resolveImportCacheTags([{ file: 'other.csv' }])).toEqual(['races', 'venues', 'horses']);
  });
});

describe('reviveDates', () => {
  it('revives ISO 8601 UTC timestamp strings back into Date objects while preserving YYYY-MM-DD', () => {
    const input = {
      onDate: '2027-05-30',
      firstRaceAt: '2027-05-30T01:00:00.000Z',
      startsAt: '2027-05-30T06:40:00Z',
      empty: null,
      nested: [{ at: '2027-12-26T06:25:00.000Z', label: 'Arima Kinen' }],
    };

    const output = reviveDates(input);
    expect(output.onDate).toBe('2027-05-30');
    expect(output.firstRaceAt).toBeInstanceOf(Date);
    expect((output.firstRaceAt as unknown as Date).toISOString()).toBe('2027-05-30T01:00:00.000Z');
    expect(output.startsAt).toBeInstanceOf(Date);
    expect((output.startsAt as unknown as Date).toISOString()).toBe('2027-05-30T06:40:00.000Z');
    expect(output.empty).toBeNull();
    expect(output.nested[0]?.at).toBeInstanceOf(Date);
    expect(output.nested[0]?.label).toBe('Arima Kinen');
  });
});
