import { isPgId } from '@/db/int4';
import type { ResaleFilterOptions, ResaleSort } from '@/modules/resale';

export type RawSearchParams = Record<string, string | string[] | undefined>;

export interface ParsedResaleMarketParams {
  raceDayParam?: string;
  raceDayId?: number;
  standParam?: string;
  standId?: number;
  sort: ResaleSort;
  cursor?: string;
  hasActiveFilters: boolean;
  isFilteredView: boolean;
  unmatchedFilter: boolean;
}

const STAND_CODES = new Set(['bend', 'main', 'finish', 'standing']);

function firstTrimmed(val: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(val) ? val[0] : val;
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseStrictPositiveInt(raw: string): number | undefined {
  if (!/^[1-9]\d{0,9}$/.test(raw)) return undefined;
  const n = Number(raw);
  return isPgId(n) ? n : undefined;
}

function resolveRaceDay(
  raw: string | undefined,
  options: ResaleFilterOptions,
): { param?: string; id?: number; unmatched: boolean } {
  if (!raw) return { unmatched: false };
  const numericId = parseStrictPositiveInt(raw);
  const found = options.raceDays.find(
    (d) => d.slug === raw || (numericId !== undefined && d.id === numericId),
  );
  if (!found) return { param: raw, unmatched: true };
  return { param: found.slug, id: found.id, unmatched: false };
}

function resolveStand(
  raw: string | undefined,
  raceDayId: number | undefined,
  options: ResaleFilterOptions,
): { param?: string; id?: number; unmatched: boolean } {
  if (!raw) return { unmatched: false };
  const scoped = raceDayId === undefined
    ? options.stands
    : options.stands.filter((s) => s.raceDayId === raceDayId);
  const numericId = parseStrictPositiveInt(raw);
  if (numericId !== undefined) {
    const found = scoped.find((s) => s.id === numericId);
    if (!found) return { param: raw, unmatched: true };
    return { param: String(found.id), id: found.id, unmatched: false };
  }
  if (STAND_CODES.has(raw)) {
    const matches = [...new Map(scoped.filter((s) => s.code === raw).map((s) => [s.id, s])).values()];
    if (matches.length === 1) {
      return { param: String(matches[0]!.id), id: matches[0]!.id, unmatched: false };
    }
  }
  return { param: raw, unmatched: true };
}

export function parseResaleMarketParams(
  rawParams: RawSearchParams,
  options: ResaleFilterOptions,
): ParsedResaleMarketParams {
  const rawRaceDay = firstTrimmed(rawParams.raceDay);
  const rawStand = firstTrimmed(rawParams.stand);
  const rawSort = firstTrimmed(rawParams.sort);
  const cursor = firstTrimmed(rawParams.cursor);
  const sort: ResaleSort = rawSort === 'recent' ? 'recent' : 'price_asc';
  const day = resolveRaceDay(rawRaceDay, options);
  const stand = resolveStand(rawStand, day.id, options);
  const hasActiveFilters = Boolean(rawRaceDay || rawStand || sort !== 'price_asc');
  const isFilteredView = Boolean(hasActiveFilters || cursor);
  return {
    raceDayParam: day.param,
    raceDayId: day.id,
    standParam: stand.param,
    standId: stand.id,
    sort,
    cursor,
    hasActiveFilters,
    isFilteredView,
    unmatchedFilter: day.unmatched || stand.unmatched,
  };
}

export function hasRawFilterOrPage(rawParams: RawSearchParams): boolean {
  return Boolean(
    firstTrimmed(rawParams.raceDay) ||
      firstTrimmed(rawParams.stand) ||
      firstTrimmed(rawParams.sort) ||
      firstTrimmed(rawParams.cursor),
  );
}

export function buildResaleHref(input: {
  raceDay?: string;
  stand?: string;
  sort?: ResaleSort;
  cursor?: string;
}): string {
  const params = new URLSearchParams();
  if (input.raceDay) params.set('raceDay', input.raceDay);
  if (input.stand) params.set('stand', input.stand);
  if (input.sort && input.sort !== 'price_asc') params.set('sort', input.sort);
  if (input.cursor) params.set('cursor', input.cursor);
  const qs = params.toString();
  return qs ? `/resale?${qs}` : '/resale';
}
