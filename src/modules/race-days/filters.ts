export type Country = 'US' | 'JP';
export type Grade = 'G1' | 'G2' | 'G3' | 'L';
export type Surface = 'dirt' | 'turf' | 'synthetic' | 'jump';

export interface SeasonFilters {
  country?: Country;
  region?: string;
  month?: number;
  grade?: Grade;
  surface?: Surface;
  q?: string;
  page: number;
}

const VALID_COUNTRIES = new Set<string>(['US', 'JP']);
const VALID_GRADES = new Set<string>(['G1', 'G2', 'G3', 'L']);
const VALID_SURFACES = new Set<string>(['dirt', 'turf', 'synthetic', 'jump']);

function firstString(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}

export function escapeLikePattern(raw: string): string {
  return raw.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
}

export function parseSeasonFilters(
  params: Record<string, string | string[] | undefined>,
): SeasonFilters {
  const filters: SeasonFilters = { page: 1 };

  const country = firstString(params.country)?.trim().toUpperCase();
  if (country && VALID_COUNTRIES.has(country)) {
    filters.country = country as Country;
  }

  const region = firstString(params.region)?.trim();
  if (region && region.length > 0 && region.length <= 100) {
    filters.region = region;
  }

  const monthRaw = firstString(params.month)?.trim();
  if (monthRaw && /^\d{1,2}$/.test(monthRaw)) {
    const month = Number(monthRaw);
    if (month >= 1 && month <= 12) {
      filters.month = month;
    }
  }

  const grade = firstString(params.grade)?.trim().toUpperCase();
  if (grade && VALID_GRADES.has(grade)) {
    filters.grade = grade as Grade;
  }

  const surface = firstString(params.surface)?.trim().toLowerCase();
  if (surface && VALID_SURFACES.has(surface)) {
    filters.surface = surface as Surface;
  }

  const q = firstString(params.q)?.trim();
  if (q && q.length > 0) {
    filters.q = q.slice(0, 100);
  }

  const pageRaw = firstString(params.page)?.trim();
  if (pageRaw && /^\d+$/.test(pageRaw)) {
    const page = Number(pageRaw);
    if (Number.isSafeInteger(page) && page >= 1) {
      filters.page = page;
    }
  }

  return filters;
}
