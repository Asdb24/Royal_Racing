import { sanitizeTextInput } from '@/lib/cache-keys';

export const JOCKEY_PAGE_SIZE = 24;

export type JockeyCountry = 'US' | 'JP';

export interface JockeyFilters {
  country?: JockeyCountry;
  q?: string;
  page: number;
}

const VALID_COUNTRIES = new Set<JockeyCountry>(['US', 'JP']);

function firstString(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function parsePositivePage(raw: string | undefined): number {
  if (!raw || !/^\d+$/.test(raw.trim())) return 1;
  const num = Number.parseInt(raw.trim(), 10);
  return Number.isSafeInteger(num) && num >= 1 ? num : 1;
}

export function parseJockeyFilters(
  params: Record<string, string | string[] | undefined>,
): JockeyFilters {
  const result: JockeyFilters = {
    page: parsePositivePage(firstString(params.page)),
  };

  const country = firstString(params.country)?.trim().toUpperCase() as JockeyCountry | undefined;
  if (country && VALID_COUNTRIES.has(country)) {
    result.country = country;
  }

  const q = sanitizeTextInput(firstString(params.q), 80);
  if (q) {
    result.q = q;
  }

  return result;
}

export interface MountRankable {
  slug: string;
  name: string;
  legend: boolean;
  wins: number;
  starts: number;
}

export function sortMountsForDisplay<T extends MountRankable>(mounts: readonly T[]): T[] {
  return [...mounts].sort((a, b) => {
    if (a.legend !== b.legend) return a.legend ? -1 : 1;
    if (a.wins !== b.wins) return b.wins - a.wins;
    if (a.starts !== b.starts) return b.starts - a.starts;
    return a.name.localeCompare(b.name, 'en');
  });
}

export function sortMountsChronologically<T extends MountRankable & { foaledYear: number }>(
  mounts: readonly T[],
): T[] {
  return [...mounts].sort((a, b) => {
    if (a.foaledYear !== b.foaledYear) return a.foaledYear - b.foaledYear;
    if (a.legend !== b.legend) return a.legend ? -1 : 1;
    if (a.wins !== b.wins) return b.wins - a.wins;
    return a.name.localeCompare(b.name, 'en');
  });
}

export function pickFeaturedMount<T extends MountRankable>(mounts: readonly T[]): T | null {
  const sorted = sortMountsForDisplay(mounts);
  return sorted[0] ?? null;
}

export function paginateJockeys<T>(
  jockeys: readonly T[],
  requestedPage: number,
): { items: T[]; total: number; page: number; pages: number; from: number; to: number } {
  const total = jockeys.length;
  if (total === 0) {
    return { items: [], total: 0, page: 1, pages: 1, from: 0, to: 0 };
  }
  const pages = Math.ceil(total / JOCKEY_PAGE_SIZE);
  const page = Math.min(Math.max(1, requestedPage), pages);
  const start = (page - 1) * JOCKEY_PAGE_SIZE;
  const items = jockeys.slice(start, start + JOCKEY_PAGE_SIZE);
  return {
    items,
    total,
    page,
    pages,
    from: start + 1,
    to: start + items.length,
  };
}
