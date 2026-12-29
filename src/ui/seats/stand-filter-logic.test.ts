import { describe, expect, it } from 'vitest';
import {
  EMPTY_STAND_FILTERS,
  filterStands,
  parseStandFiltersFromSearch,
  writeStandFiltersToParams,
} from './stand-filter-logic';
import type { StandSummary } from './types';

const stands: StandSummary[] = [
  { code: 'bend', kind: 'reserved', name: 'Bend', description: '', priceMinor: 4500, currency: 'USD', covered: false, viewLabel: 'Turn', freeCount: 100, wheelchairFreeCount: 2 },
  { code: 'main', kind: 'reserved', name: 'Main', description: '', priceMinor: 12000, currency: 'USD', covered: true, viewLabel: 'Main', freeCount: 0, wheelchairFreeCount: 0 },
  { code: 'finish', kind: 'reserved', name: 'Finish', description: '', priceMinor: 28000, currency: 'USD', covered: true, viewLabel: 'Finish', freeCount: 10, wheelchairFreeCount: 1 },
  { code: 'standing', kind: 'general', name: 'Standing', description: '', priceMinor: 2500, currency: 'USD', covered: false, viewLabel: 'Rail', freeCount: 50, wheelchairFreeCount: 0 },
];

describe('stand filter logic', () => {
  it('filters by price, roof, finish view, availability, and wheelchair', () => {
    expect(filterStands(stands, { ...EMPTY_STAND_FILTERS, maxPriceMinor: 10000 }).map((s) => s.code)).toEqual(['bend', 'standing']);
    expect(filterStands(stands, { ...EMPTY_STAND_FILTERS, coveredOnly: true }).map((s) => s.code)).toEqual(['main', 'finish']);
    expect(filterStands(stands, { ...EMPTY_STAND_FILTERS, finishViewOnly: true }).map((s) => s.code)).toEqual(['finish']);
    expect(filterStands(stands, { ...EMPTY_STAND_FILTERS, availableOnly: true }).map((s) => s.code)).toEqual(['bend', 'finish', 'standing']);
    expect(filterStands(stands, { ...EMPTY_STAND_FILTERS, wheelchairOnly: true }).map((s) => s.code)).toEqual(['bend', 'finish']);
  });

  it('round-trips filters through URL search params', () => {
    const params = new URLSearchParams('stand=main');
    const filters = {
      maxPriceMinor: 12000,
      coveredOnly: true,
      finishViewOnly: false,
      availableOnly: true,
      wheelchairOnly: true,
    };
    writeStandFiltersToParams(params, filters);
    expect(parseStandFiltersFromSearch(params.toString())).toEqual(filters);
  });
});
