import type { Country, Discipline, GradeFilter, SeasonFilters, Surface } from '@/modules/race-days';
import {
  normalizeCountry,
  normalizeDiscipline,
  normalizeGradeFilter,
  normalizeSurface,
  sanitizeTextInput,
} from './cache-keys';

export interface SeasonQueryParams {
  season?: number;
  country?: Country;
  region?: string;
  month?: number;
  grade?: GradeFilter;
  discipline?: Discipline;
  surface?: Surface;
  q?: string;
  view?: 'all';
  page: number;
}

export interface SeasonFilterChip {
  key: 'country' | 'region' | 'month' | 'grade' | 'discipline' | 'surface' | 'q';
  label: string;
  removeHref: string;
}

function firstString(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export function normalizeSearchQuery(raw: string | undefined): string | undefined {
  return sanitizeTextInput(raw, 100);
}

export function parseSeasonSearchParams(
  rawParams: Record<string, string | string[] | undefined>,
): SeasonQueryParams {
  const params: SeasonQueryParams = { page: 1 };

  const seasonRaw = sanitizeTextInput(firstString(rawParams.season), 6);
  if (seasonRaw && /^\d{4}$/.test(seasonRaw)) {
    const year = Number(seasonRaw);
    if (year >= 2000 && year <= 2100) params.season = year;
  }

  const country = normalizeCountry(sanitizeTextInput(firstString(rawParams.country), 10));
  if (country) params.country = country;

  const region = sanitizeTextInput(firstString(rawParams.region), 100);
  if (region) params.region = region;

  const monthRaw = sanitizeTextInput(firstString(rawParams.month), 4);
  if (monthRaw && /^\d{1,2}$/.test(monthRaw)) {
    const month = Number(monthRaw);
    if (month >= 1 && month <= 12) params.month = month;
  }

  const grade = normalizeGradeFilter(sanitizeTextInput(firstString(rawParams.grade), 16));
  if (grade) params.grade = grade;

  const discipline = normalizeDiscipline(sanitizeTextInput(firstString(rawParams.discipline), 16));
  if (discipline) params.discipline = discipline;

  const surface = normalizeSurface(sanitizeTextInput(firstString(rawParams.surface), 20));
  if (surface) params.surface = surface;

  const q = normalizeSearchQuery(firstString(rawParams.q));
  if (q) params.q = q;

  const view = sanitizeTextInput(firstString(rawParams.view), 10)?.toLowerCase();
  if (view === 'all') params.view = 'all';

  const pageRaw = sanitizeTextInput(firstString(rawParams.page), 16);
  if (pageRaw && /^\d+$/.test(pageRaw)) {
    const page = Number(pageRaw);
    if (Number.isSafeInteger(page) && page >= 1) params.page = page;
  }

  return params;
}

export function toSeasonFilters(params: SeasonQueryParams): SeasonFilters {
  const filters: SeasonFilters = { page: params.page };
  if (params.country) filters.country = params.country;
  if (params.region) filters.region = params.region;
  if (params.month !== undefined) filters.month = params.month;
  if (params.grade) filters.grade = params.grade;
  if (params.discipline) filters.discipline = params.discipline;
  if (params.surface) filters.surface = params.surface;
  if (params.q) filters.q = params.q;
  return filters;
}

export function buildSeasonHref(
  params: SeasonQueryParams,
  patch: Partial<SeasonQueryParams> = {},
): string {
  const merged: SeasonQueryParams = { ...params, ...patch };
  const qs = new URLSearchParams();
  if (merged.season !== undefined) qs.set('season', String(merged.season));
  if (merged.country) qs.set('country', merged.country);
  if (merged.region) qs.set('region', merged.region);
  if (merged.month !== undefined) qs.set('month', String(merged.month));
  if (merged.grade) qs.set('grade', merged.grade);
  if (merged.discipline) qs.set('discipline', merged.discipline);
  if (merged.surface) qs.set('surface', merged.surface);
  if (merged.q) qs.set('q', merged.q);
  if (merged.view === 'all') qs.set('view', 'all');
  if (merged.page > 1) qs.set('page', String(merged.page));
  const query = qs.toString();
  return query ? `/season?${query}` : '/season';
}

export function seasonParamsToRecord(
  params: SeasonQueryParams,
): Record<string, string | undefined> {
  return {
    season: params.season !== undefined ? String(params.season) : undefined,
    country: params.country,
    region: params.region,
    month: params.month !== undefined ? String(params.month) : undefined,
    grade: params.grade,
    discipline: params.discipline,
    surface: params.surface,
    q: params.q,
    view: params.view,
  };
}

export function hasActiveSeasonFilters(params: SeasonQueryParams): boolean {
  return Boolean(
    params.country ||
      params.region ||
      params.month !== undefined ||
      params.grade ||
      params.discipline ||
      params.surface ||
      params.q,
  );
}

export function countActiveAdvancedFilters(params: SeasonQueryParams): number {
  let count = 0;
  if (params.country) count += 1;
  if (params.region) count += 1;
  if (params.month !== undefined) count += 1;
  if (params.grade) count += 1;
  if (params.discipline) count += 1;
  if (params.surface) count += 1;
  return count;
}

export interface SeasonChipFormatters {
  country: (code: Country) => string;
  region: (region: string) => string;
  month: (month: number) => string;
  grade: (grade: GradeFilter) => string;
  discipline: (discipline: Discipline) => string;
  surface: (surface: Surface) => string;
  search: (q: string) => string;
}

export function buildSeasonFilterChips(
  params: SeasonQueryParams,
  formatters: SeasonChipFormatters,
): SeasonFilterChip[] {
  const chips: SeasonFilterChip[] = [];
  if (params.country) {
    chips.push({
      key: 'country',
      label: formatters.country(params.country),
      removeHref: buildSeasonHref(params, { country: undefined, region: undefined, page: 1 }),
    });
  }
  if (params.region) {
    chips.push({
      key: 'region',
      label: formatters.region(params.region),
      removeHref: buildSeasonHref(params, { region: undefined, page: 1 }),
    });
  }
  if (params.month !== undefined) {
    chips.push({
      key: 'month',
      label: formatters.month(params.month),
      removeHref: buildSeasonHref(params, { month: undefined, page: 1 }),
    });
  }
  if (params.grade) {
    chips.push({
      key: 'grade',
      label: formatters.grade(params.grade),
      removeHref: buildSeasonHref(params, { grade: undefined, page: 1 }),
    });
  }
  if (params.discipline) {
    chips.push({
      key: 'discipline',
      label: formatters.discipline(params.discipline),
      removeHref: buildSeasonHref(params, { discipline: undefined, page: 1 }),
    });
  }
  if (params.surface) {
    chips.push({
      key: 'surface',
      label: formatters.surface(params.surface),
      removeHref: buildSeasonHref(params, { surface: undefined, page: 1 }),
    });
  }
  if (params.q) {
    chips.push({
      key: 'q',
      label: formatters.search(params.q),
      removeHref: buildSeasonHref(params, { q: undefined, page: 1 }),
    });
  }
  return chips;
}
