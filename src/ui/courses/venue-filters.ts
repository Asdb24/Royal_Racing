import { normalizeSearchText } from '@/db/text';
import { sanitizeTextInput } from '@/lib/cache-keys';
import type { VenueListItem, VenueListSort } from '@/modules/catalog';
import { formatRegion } from './region-names';

export const VENUE_PAGE_SIZE = 24;

export type VenueCountry = 'US' | 'JP';
export type VenueStatus = VenueListItem['status'];
export type VenueSurface = VenueListItem['surface'][number];

export interface VenueFilters {
  country?: VenueCountry;
  region?: string;
  status?: VenueStatus;
  surface?: VenueSurface;
  sort: VenueListSort;
  q?: string;
  page: number;
}

const VALID_COUNTRIES = new Set<VenueCountry>(['US', 'JP']);
const VALID_STATUSES = new Set<VenueStatus>(['active', 'seasonal', 'suspended', 'closed']);
const VALID_SURFACES = new Set<VenueSurface>(['dirt', 'turf', 'synthetic']);
const VALID_SORTS = new Set<VenueListSort>(['upcoming', 'name']);

function firstString(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

function parsePositivePage(raw: string | undefined): number {
  if (!raw || !/^\d+$/.test(raw.trim())) return 1;
  const num = Number.parseInt(raw.trim(), 10);
  return Number.isSafeInteger(num) && num >= 1 ? num : 1;
}

export function parseVenueFilters(
  params: Record<string, string | string[] | undefined>,
): VenueFilters {
  const sortRaw = firstString(params.sort)?.trim().toLowerCase() as VenueListSort | undefined;
  const result: VenueFilters = {
    sort: sortRaw && VALID_SORTS.has(sortRaw) ? sortRaw : 'upcoming',
    page: parsePositivePage(firstString(params.page)),
  };

  const country = firstString(params.country)?.trim().toUpperCase() as VenueCountry | undefined;
  if (country && VALID_COUNTRIES.has(country)) {
    result.country = country;
  }

  const region = firstString(params.region)?.replaceAll('\u0000', '').trim();
  if (region && region.length <= 80) {
    result.region = region;
  }

  const status = firstString(params.status)?.trim().toLowerCase() as VenueStatus | undefined;
  if (status && VALID_STATUSES.has(status)) {
    result.status = status;
  }

  const surface = firstString(params.surface)?.trim().toLowerCase() as VenueSurface | undefined;
  if (surface && VALID_SURFACES.has(surface)) {
    result.surface = surface;
  }

  const q = sanitizeTextInput(firstString(params.q), 80);
  if (q) {
    result.q = q;
  }

  return result;
}

export function filterVenues(
  venues: readonly VenueListItem[],
  filters: VenueFilters,
): VenueListItem[] {
  const needle = filters.q ? normalizeSearchText(filters.q).toLowerCase() : undefined;
  return venues.filter((venue) => {
    if (filters.country && venue.country !== filters.country) return false;
    if (filters.region && venue.region.toLowerCase() !== filters.region.toLowerCase()) return false;
    if (filters.status && venue.status !== filters.status) return false;
    if (filters.surface && !venue.surface.includes(filters.surface)) return false;
    if (needle) {
      const haystacks = [
        venue.nameEn,
        venue.nameJa ?? '',
        venue.region,
        formatRegion(venue.region, 'ja'),
      ];
      if (!haystacks.some((h) => normalizeSearchText(h).toLowerCase().includes(needle))) return false;
    }
    return true;
  });
}

export function extractRegionOptions(
  venues: readonly VenueListItem[],
  country?: VenueCountry,
): string[] {
  const seen = new Set<string>();
  for (const venue of venues) {
    if (country && venue.country !== country) continue;
    seen.add(venue.region);
  }
  return [...seen].sort((a, b) => a.localeCompare(b, 'en'));
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  pages: number;
  from: number;
  to: number;
}

export function paginateVenues(
  venues: readonly VenueListItem[],
  requestedPage: number,
): PaginatedResult<VenueListItem> {
  const total = venues.length;
  if (total === 0) {
    return { items: [], total: 0, page: 1, pages: 1, from: 0, to: 0 };
  }
  const pages = Math.ceil(total / VENUE_PAGE_SIZE);
  const page = Math.min(Math.max(1, requestedPage), pages);
  const start = (page - 1) * VENUE_PAGE_SIZE;
  const items = venues.slice(start, start + VENUE_PAGE_SIZE);
  return {
    items,
    total,
    page,
    pages,
    from: start + 1,
    to: start + items.length,
  };
}
