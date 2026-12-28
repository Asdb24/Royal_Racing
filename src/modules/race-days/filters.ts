import { escapeLikePattern } from '@/db/like';
import { normalizeSearchText } from '@/db/text';

export { escapeLikePattern };

export type Country = 'US' | 'JP';
export type Grade = 'G1' | 'G2' | 'G3' | 'L';
export type GradeFilter = Grade | 'ungraded';
export type Discipline = 'gallop' | 'harness' | 'banei';
export type Surface = 'dirt' | 'turf' | 'synthetic' | 'jump';
export type RaceWhen = 'upcoming' | 'all';

export interface SeasonFilters {
  country?: Country;
  region?: string;
  month?: number;
  grade?: GradeFilter;
  discipline?: Discipline;
  surface?: Surface;
  q?: string;
  when?: RaceWhen;
  page: number;
}

const VALID_COUNTRIES = new Set<string>(['US', 'JP']);
const VALID_GRADES = new Set<string>(['G1', 'G2', 'G3', 'L']);
const VALID_SURFACES = new Set<string>(['dirt', 'turf', 'synthetic', 'jump']);
const DISCIPLINE_LOOKUP: Record<string, Discipline> = {
  gallop: 'gallop',
  harness: 'harness',
  banei: 'banei',
};

function firstString(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}

export function parseSeasonFilters(
  params: Record<string, string | string[] | undefined>,
): SeasonFilters {
  const filters: SeasonFilters = { page: 1, when: 'upcoming' };

  const whenRaw = firstString(params.when)?.trim().toLowerCase();
  if (whenRaw === 'all') {
    filters.when = 'all';
  }

  const country = firstString(params.country)?.trim().toUpperCase();
  if (country && VALID_COUNTRIES.has(country)) {
    filters.country = country as Country;
  }

  const regionRaw = firstString(params.region);
  const region = regionRaw === undefined ? undefined : normalizeSearchText(regionRaw);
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

  const gradeRaw = firstString(params.grade)?.trim();
  const gradeUpper = gradeRaw?.toUpperCase();
  if (gradeRaw?.toLowerCase() === 'ungraded') {
    filters.grade = 'ungraded';
  } else if (gradeUpper && VALID_GRADES.has(gradeUpper)) {
    filters.grade = gradeUpper as Grade;
  }

  const disciplineRaw = firstString(params.discipline)?.trim().toLowerCase();
  const discipline =
    disciplineRaw && Object.hasOwn(DISCIPLINE_LOOKUP, disciplineRaw)
      ? DISCIPLINE_LOOKUP[disciplineRaw]
      : undefined;
  if (discipline) {
    filters.discipline = discipline;
  }

  const surface = firstString(params.surface)?.trim().toLowerCase();
  if (surface && VALID_SURFACES.has(surface)) {
    filters.surface = surface as Surface;
  }

  const qRaw = firstString(params.q);
  const q =
    qRaw === undefined ? undefined : Array.from(normalizeSearchText(qRaw)).slice(0, 100).join('').trim();
  if (q && q.length > 0) {
    filters.q = q;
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
