import type { Country, Discipline, GradeFilter, SeasonFilters, Surface } from '@/modules/race-days';

export class CacheSkipError extends Error {
  constructor() {
    super('Result intentionally skipped from cache');
    this.name = 'CacheSkipError';
  }
}

const COUNTRY_LOOKUP: Record<string, Country> = { US: 'US', JP: 'JP' };
const GRADE_FILTER_LOOKUP: Record<string, GradeFilter> = {
  G1: 'G1',
  G2: 'G2',
  G3: 'G3',
  L: 'L',
  UNGRADED: 'ungraded',
};
const DISCIPLINE_LOOKUP: Record<string, Discipline> = {
  gallop: 'gallop',
  harness: 'harness',
  banei: 'banei',
};
const SURFACE_LOOKUP: Record<string, Surface> = {
  dirt: 'dirt',
  turf: 'turf',
  synthetic: 'synthetic',
  jump: 'jump',
};
const VALID_HORSE_SORTS: Record<string, 'name' | 'wins' | 'year'> = {
  name: 'name',
  wins: 'wins',
  year: 'year',
};
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_SLUG_LENGTH = 120;
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F-\u009F]/g;

export function sanitizeTextInput(raw: string | undefined, maxCodePoints = 100): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .normalize('NFKC')
    .replace(CONTROL_CHARS_RE, '')
    .trim()
    .replace(/\s+/g, ' ');
  if (cleaned.length === 0) return undefined;
  return Array.from(cleaned).slice(0, maxCodePoints).join('');
}

export function normalizeSlug(raw: string): string | null {
  const cleaned = raw.replace(CONTROL_CHARS_RE, '').trim().toLowerCase();
  if (cleaned.length === 0 || cleaned.length > MAX_SLUG_LENGTH) {
    return null;
  }
  return SLUG_RE.test(cleaned) ? cleaned : null;
}

export function normalizeCountry(raw?: string): Country | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(CONTROL_CHARS_RE, '').trim().toUpperCase();
  return Object.hasOwn(COUNTRY_LOOKUP, cleaned) ? COUNTRY_LOOKUP[cleaned] : undefined;
}

export function normalizeGradeFilter(raw?: string): GradeFilter | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(CONTROL_CHARS_RE, '').trim().toUpperCase();
  return Object.hasOwn(GRADE_FILTER_LOOKUP, cleaned) ? GRADE_FILTER_LOOKUP[cleaned] : undefined;
}

export function normalizeDiscipline(raw?: string): Discipline | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(CONTROL_CHARS_RE, '').trim().toLowerCase();
  return Object.hasOwn(DISCIPLINE_LOOKUP, cleaned) ? DISCIPLINE_LOOKUP[cleaned] : undefined;
}

export function normalizeSurface(raw?: string): Surface | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(CONTROL_CHARS_RE, '').trim().toLowerCase();
  return Object.hasOwn(SURFACE_LOOKUP, cleaned) ? SURFACE_LOOKUP[cleaned] : undefined;
}

export function normalizeHorseSort(raw?: string): 'name' | 'wins' | 'year' {
  if (!raw) return 'name';
  const cleaned = raw.replace(CONTROL_CHARS_RE, '').trim().toLowerCase();
  return Object.hasOwn(VALID_HORSE_SORTS, cleaned) ? VALID_HORSE_SORTS[cleaned]! : 'name';
}

export interface NormalizedSeasonCacheInput {
  hasSearch: boolean;
  q?: string;
  country?: Country;
  regionRaw?: string;
  month?: number;
  grade?: GradeFilter;
  discipline?: Discipline;
  surface?: Surface;
  requestedPage: number;
}

export function normalizeSeasonFiltersForCache(
  filters: SeasonFilters,
): NormalizedSeasonCacheInput {
  const q = sanitizeTextInput(filters.q, 100);
  const country = normalizeCountry(filters.country);
  const regionRaw = sanitizeTextInput(filters.region, 100);

  let month: number | undefined;
  if (
    typeof filters.month === 'number' &&
    Number.isInteger(filters.month) &&
    filters.month >= 1 &&
    filters.month <= 12
  ) {
    month = filters.month;
  }

  const grade = normalizeGradeFilter(filters.grade);
  const discipline = normalizeDiscipline(filters.discipline);
  const surface = normalizeSurface(filters.surface);

  const requestedPage =
    typeof filters.page === 'number' && Number.isSafeInteger(filters.page) && filters.page >= 1
      ? filters.page
      : 1;

  return {
    hasSearch: Boolean(q && q.length > 0),
    q,
    country,
    regionRaw,
    month,
    grade,
    discipline,
    surface,
    requestedPage,
  };
}

export function toFiniteRaceFilters(
  normalized: NormalizedSeasonCacheInput,
  canonicalRegion: string | undefined,
  page: number,
): SeasonFilters {
  const result: SeasonFilters = { page };
  if (normalized.country) result.country = normalized.country;
  if (canonicalRegion) result.region = canonicalRegion;
  if (normalized.month !== undefined) result.month = normalized.month;
  if (normalized.grade) result.grade = normalized.grade;
  if (normalized.discipline) result.discipline = normalized.discipline;
  if (normalized.surface) result.surface = normalized.surface;
  return result;
}
