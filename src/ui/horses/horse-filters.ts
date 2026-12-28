import { sanitizeTextInput } from '@/lib/cache-keys';

export const HORSE_PAGE_SIZE = 24;

export type HorseCountry = 'US' | 'JP';
export type HorseStatusFilter = 'active' | 'retired';
export type HorseSort = 'name' | 'wins' | 'year';

export interface HorseFilters {
  country?: HorseCountry;
  status?: HorseStatusFilter;
  legend?: boolean;
  sort: HorseSort;
  q?: string;
  page: number;
}

const VALID_COUNTRIES = new Set<HorseCountry>(['US', 'JP']);
const VALID_STATUSES = new Set<HorseStatusFilter>(['active', 'retired']);
const VALID_SORTS = new Set<HorseSort>(['name', 'wins', 'year']);

function firstString(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function parsePositivePage(raw: string | undefined): number {
  if (!raw || !/^\d+$/.test(raw.trim())) return 1;
  const num = Number.parseInt(raw.trim(), 10);
  return Number.isSafeInteger(num) && num >= 1 ? num : 1;
}

export function parseHorseFilters(
  params: Record<string, string | string[] | undefined>,
): HorseFilters {
  const sortRaw = firstString(params.sort)?.trim().toLowerCase() as HorseSort | undefined;
  const result: HorseFilters = {
    sort: sortRaw && VALID_SORTS.has(sortRaw) ? sortRaw : 'name',
    page: parsePositivePage(firstString(params.page)),
  };

  const country = firstString(params.country)?.trim().toUpperCase() as HorseCountry | undefined;
  if (country && VALID_COUNTRIES.has(country)) {
    result.country = country;
  }

  const status = firstString(params.status)?.trim().toLowerCase() as HorseStatusFilter | undefined;
  if (status && VALID_STATUSES.has(status)) {
    result.status = status;
  }

  const legend = firstString(params.legend)?.trim().toLowerCase();
  if (legend === '1' || legend === 'true') {
    result.legend = true;
  }

  const q = sanitizeTextInput(firstString(params.q), 80);
  if (q) {
    result.q = q;
  }

  return result;
}

export function filterHorsesByStatus<T extends { active: boolean }>(
  horses: readonly T[],
  status?: HorseStatusFilter,
): T[] {
  if (status === 'active') return horses.filter((h) => h.active);
  if (status === 'retired') return horses.filter((h) => !h.active);
  return [...horses];
}

export function isWinlessHorse(horse: { starts: number; wins: number }): boolean {
  return horse.starts > 0 && horse.wins === 0;
}

export function paginateHorses<T>(
  horses: readonly T[],
  requestedPage: number,
): { items: T[]; total: number; page: number; pages: number; from: number; to: number } {
  const total = horses.length;
  if (total === 0) {
    return { items: [], total: 0, page: 1, pages: 1, from: 0, to: 0 };
  }
  const pages = Math.ceil(total / HORSE_PAGE_SIZE);
  const page = Math.min(Math.max(1, requestedPage), pages);
  const start = (page - 1) * HORSE_PAGE_SIZE;
  const items = horses.slice(start, start + HORSE_PAGE_SIZE);
  return {
    items,
    total,
    page,
    pages,
    from: start + 1,
    to: start + items.length,
  };
}
