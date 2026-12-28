import type { Country, Grade, SeasonFilters, Surface } from '@/modules/race-days';

export class CacheSkipError extends Error {
  constructor() {
    super('Result intentionally skipped from cache');
    this.name = 'CacheSkipError';
  }
}

const VALID_COUNTRIES = new Set<string>(['US', 'JP']);
const VALID_GRADES = new Set<string>(['G1', 'G2', 'G3', 'L']);
const VALID_SURFACES = new Set<string>(['dirt', 'turf', 'synthetic', 'jump']);
const VALID_HORSE_SORTS = new Set<string>(['name', 'wins', 'year']);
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
  return VALID_COUNTRIES.has(cleaned) ? (cleaned as Country) : undefined;
}

export function normalizeHorseSort(raw?: string): 'name' | 'wins' | 'year' {
  if (!raw) return 'name';
  const cleaned = raw.replace(CONTROL_CHARS_RE, '').trim().toLowerCase();
  return VALID_HORSE_SORTS.has(cleaned) ? (cleaned as 'name' | 'wins' | 'year') : 'name';
}

export interface NormalizedSeasonCacheInput {
  hasSearch: boolean;
  q?: string;
  country?: Country;
  regionRaw?: string;
  month?: number;
  grade?: Grade;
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

  const gradeRaw = filters.grade?.replace(CONTROL_CHARS_RE, '').trim().toUpperCase();
  const grade = gradeRaw && VALID_GRADES.has(gradeRaw) ? (gradeRaw as Grade) : undefined;

  const surfaceRaw = filters.surface?.replace(CONTROL_CHARS_RE, '').trim().toLowerCase();
  const surface =
    surfaceRaw && VALID_SURFACES.has(surfaceRaw) ? (surfaceRaw as Surface) : undefined;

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
  if (normalized.surface) result.surface = normalized.surface;
  return result;
}
