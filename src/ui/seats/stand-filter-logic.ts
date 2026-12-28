import type { StandCode, StandSummary } from './types';

export interface StandFilterState {
  maxPriceMinor: number | null;
  coveredOnly: boolean;
  finishViewOnly: boolean;
  availableOnly: boolean;
  wheelchairOnly: boolean;
}

export const EMPTY_STAND_FILTERS: StandFilterState = {
  maxPriceMinor: null,
  coveredOnly: false,
  finishViewOnly: false,
  availableOnly: false,
  wheelchairOnly: false,
};

export function parseStandFiltersFromSearch(search: string): StandFilterState {
  const params = new URLSearchParams(search);
  const maxRaw = params.get('maxPrice');
  const parsedMax = maxRaw && /^\d+$/.test(maxRaw) ? Number.parseInt(maxRaw, 10) : null;
  return {
    maxPriceMinor: parsedMax !== null && Number.isFinite(parsedMax) ? parsedMax : null,
    coveredOnly: params.get('covered') === '1',
    finishViewOnly: params.get('finish') === '1',
    availableOnly: params.get('available') === '1',
    wheelchairOnly: params.get('wc') === '1',
  };
}

export function writeStandFiltersToParams(
  params: URLSearchParams,
  filters: StandFilterState,
): void {
  if (filters.maxPriceMinor !== null) {
    params.set('maxPrice', String(filters.maxPriceMinor));
  } else {
    params.delete('maxPrice');
  }
  if (filters.coveredOnly) params.set('covered', '1');
  else params.delete('covered');
  if (filters.finishViewOnly) params.set('finish', '1');
  else params.delete('finish');
  if (filters.availableOnly) params.set('available', '1');
  else params.delete('available');
  if (filters.wheelchairOnly) params.set('wc', '1');
  else params.delete('wc');
}

export function filterStands(
  stands: readonly StandSummary[],
  filters: StandFilterState,
  trackViews?: Partial<Record<StandCode, string>>,
): StandSummary[] {
  return stands.filter((stand) => {
    if (filters.maxPriceMinor !== null && stand.priceMinor > filters.maxPriceMinor) {
      return false;
    }
    if (filters.coveredOnly && !stand.covered) {
      return false;
    }
    if (filters.finishViewOnly) {
      const viewKey = (trackViews?.[stand.code] ?? stand.code).toLowerCase();
      if (viewKey !== 'finish' && stand.code !== 'finish') return false;
    }
    if (filters.availableOnly && stand.freeCount <= 0) {
      return false;
    }
    if (filters.wheelchairOnly && stand.wheelchairFreeCount <= 0) {
      return false;
    }
    return true;
  });
}

export function hasActiveStandFilters(filters: StandFilterState): boolean {
  return (
    filters.maxPriceMinor !== null ||
    filters.coveredOnly ||
    filters.finishViewOnly ||
    filters.availableOnly ||
    filters.wheelchairOnly
  );
}
