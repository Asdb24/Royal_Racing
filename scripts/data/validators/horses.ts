import type { ValidationContext } from './csv-reader.ts';
import { addError, loadCsv } from './csv-reader.ts';
import {
  COUNTRIES,
  HEX_COLOR_RE,
  INT_RE,
  SLUG_RE,
  URL_RE,
  YEAR_RE,
  isBool,
  isValidDate,
} from './prose-rules.ts';

export const HORSES_HEADERS = [
  'slug',
  'name',
  'name_ja',
  'country',
  'foaled_year',
  'sex',
  'starts',
  'wins',
  'record_as_of',
  'active',
  'legend',
  'silk_pattern',
  'silk_color_a',
  'silk_color_b',
  'source_url',
];

const SEXES = new Set(['horse', 'mare', 'gelding']);
const SILK_PATTERNS = new Set(['chevron', 'hoop', 'diamond', 'spot']);

export interface HorsesResult {
  rowCount: number;
  horseSlugs: Set<string>;
  horseWins: Map<string, number>;
  countByCountry: Record<string, number>;
  activeByCountry: Record<string, number>;
}

function validateHorseRow(
  ctx: ValidationContext,
  line: number,
  fields: Record<string, string>,
  result: HorsesResult,
): void {
  const file = 'horses.csv';
  const slug = fields['slug']!;
  let uniqueSlug = false;
  if (!SLUG_RE.test(slug)) {
    addError(ctx, file, line, `Invalid slug "${slug}".`);
  } else if (result.horseSlugs.has(slug)) {
    addError(ctx, file, line, `Duplicate horse slug "${slug}".`);
  } else {
    result.horseSlugs.add(slug);
    uniqueSlug = true;
  }

  if (!fields['name']!.trim()) addError(ctx, file, line, 'name is required.');
  const country = fields['country']!;
  if (!COUNTRIES.has(country)) {
    addError(ctx, file, line, `Invalid country "${country}" (expected US|JP).`);
  } else {
    result.countByCountry[country] = (result.countByCountry[country] ?? 0) + 1;
  }
  if (country === 'JP' && !fields['name_ja']!.trim()) {
    addError(ctx, file, line, 'name_ja is required for JP horses.');
  }

  const foaled = fields['foaled_year']!;
  if (!YEAR_RE.test(foaled)) {
    addError(ctx, file, line, `Invalid foaled_year "${foaled}".`);
  } else {
    const y = Number.parseInt(foaled, 10);
    if (y < 1850 || y > 2026) addError(ctx, file, line, `Out-of-range foaled_year "${foaled}".`);
  }
  if (!SEXES.has(fields['sex']!)) {
    addError(ctx, file, line, `Invalid sex "${fields['sex']}" (expected horse|mare|gelding).`);
  }

  const startsStr = fields['starts']!;
  const winsStr = fields['wins']!;
  if (!INT_RE.test(startsStr) || !INT_RE.test(winsStr)) {
    addError(ctx, file, line, `starts ("${startsStr}") and wins ("${winsStr}") must be non-negative integers.`);
  } else {
    const starts = Number.parseInt(startsStr, 10);
    const wins = Number.parseInt(winsStr, 10);
    if (wins > starts) addError(ctx, file, line, `wins (${wins}) exceeds starts (${starts}).`);
    if (uniqueSlug) result.horseWins.set(slug, wins);
  }

  validateHorseFlags(ctx, file, line, fields, country, result.activeByCountry);
  validateHorseAppearance(ctx, file, line, fields);
}

function validateHorseFlags(
  ctx: ValidationContext,
  file: string,
  line: number,
  fields: Record<string, string>,
  country: string,
  activeByCountry: Record<string, number>,
): void {
  const active = fields['active']!;
  const recordAsOf = fields['record_as_of']!;
  if (!isBool(active)) {
    addError(ctx, file, line, `Invalid active boolean "${active}".`);
  } else if (active === 'true') {
    if (COUNTRIES.has(country)) activeByCountry[country] = (activeByCountry[country] ?? 0) + 1;
    const check = isValidDate(recordAsOf);
    if (!check.valid) {
      addError(ctx, file, line, `record_as_of "${recordAsOf}" must be valid YYYY-MM-DD when active=true.`);
    } else if (recordAsOf < '2026-07-01' || recordAsOf > '2026-12-31') {
      addError(ctx, file, line, `record_as_of "${recordAsOf}" must be in 2026-07-01..2026-12-31 for active horses.`);
    }
  } else if (recordAsOf !== '') {
    addError(ctx, file, line, `record_as_of must be empty when active=false (got "${recordAsOf}").`);
  }
  if (!isBool(fields['legend']!)) {
    addError(ctx, file, line, `Invalid legend boolean "${fields['legend']}".`);
  }
}

function validateHorseAppearance(
  ctx: ValidationContext,
  file: string,
  line: number,
  fields: Record<string, string>,
): void {
  if (!SILK_PATTERNS.has(fields['silk_pattern']!)) {
    addError(ctx, file, line, `Invalid silk_pattern "${fields['silk_pattern']}".`);
  }
  const colorA = fields['silk_color_a']!;
  const colorB = fields['silk_color_b']!;
  if (!HEX_COLOR_RE.test(colorA)) addError(ctx, file, line, `Invalid silk_color_a "${colorA}".`);
  if (!HEX_COLOR_RE.test(colorB)) addError(ctx, file, line, `Invalid silk_color_b "${colorB}".`);
  if (colorA.toLowerCase() === colorB.toLowerCase()) {
    addError(ctx, file, line, `silk_color_a and silk_color_b must differ ("${colorA}").`);
  }
  if (!URL_RE.test(fields['source_url']!)) {
    addError(ctx, file, line, `Invalid source_url "${fields['source_url']}".`);
  }
}

function validateHorseTotals(ctx: ValidationContext, result: HorsesResult): void {
  const file = 'horses.csv';
  if ((result.countByCountry['US'] ?? 0) < 12) {
    addError(ctx, file, null, `Need at least 12 US horses, found ${result.countByCountry['US']}.`);
  }
  if ((result.countByCountry['JP'] ?? 0) < 12) {
    addError(ctx, file, null, `Need at least 12 JP horses, found ${result.countByCountry['JP']}.`);
  }
  if ((result.activeByCountry['US'] ?? 0) < 8) {
    addError(ctx, file, null, `Need at least 8 active US horses, found ${result.activeByCountry['US']}.`);
  }
  if ((result.activeByCountry['JP'] ?? 0) < 8) {
    addError(ctx, file, null, `Need at least 8 active JP horses, found ${result.activeByCountry['JP']}.`);
  }
}

export function validateHorses(ctx: ValidationContext, dataDir: string): HorsesResult {
  const result: HorsesResult = {
    rowCount: 0,
    horseSlugs: new Set<string>(),
    horseWins: new Map<string, number>(),
    countByCountry: { US: 0, JP: 0 },
    activeByCountry: { US: 0, JP: 0 },
  };
  const csv = loadCsv(ctx, dataDir, 'horses.csv', HORSES_HEADERS);
  if (!csv) return result;
  result.rowCount = csv.rows.length;
  for (const { line, fields } of csv.rows) {
    validateHorseRow(ctx, line, fields, result);
  }
  validateHorseTotals(ctx, result);
  return result;
}
