import type { ValidationContext } from './csv-reader.ts';
import { addError, loadCsv } from './csv-reader.ts';
import {
  COUNTRIES,
  SLUG_RE,
  URL_RE,
  checkJaProse,
  checkLatinProse,
  checkTextRules,
} from './prose-rules.ts';

export const JOCKEYS_HEADERS = [
  'slug',
  'name',
  'name_ja',
  'country',
  'note_en',
  'note_ja',
  'note_vi',
  'source_url',
];

export interface JockeysResult {
  rowCount: number;
  jockeySlugs: Set<string>;
  countByCountry: Record<string, number>;
}

function validateJockeyRow(
  ctx: ValidationContext,
  line: number,
  fields: Record<string, string>,
  result: JockeysResult,
): void {
  const file = 'jockeys.csv';
  const slug = fields['slug']!;
  if (!SLUG_RE.test(slug)) {
    addError(ctx, file, line, `Invalid slug "${slug}".`);
  } else if (result.jockeySlugs.has(slug)) {
    addError(ctx, file, line, `Duplicate jockey slug "${slug}".`);
  } else {
    result.jockeySlugs.add(slug);
  }

  if (!fields['name']!.trim()) addError(ctx, file, line, 'name is required.');
  const country = fields['country']!;
  if (!COUNTRIES.has(country)) {
    addError(ctx, file, line, `Invalid country "${country}" (expected US|JP).`);
  } else {
    result.countByCountry[country] = (result.countByCountry[country] ?? 0) + 1;
  }

  const noteEn = fields['note_en']!;
  const noteJa = fields['note_ja']!;
  const noteVi = fields['note_vi']!;
  if (!noteEn.trim()) addError(ctx, file, line, 'note_en is required.');
  if (!noteJa.trim()) addError(ctx, file, line, 'note_ja is required.');
  if (!noteVi.trim()) addError(ctx, file, line, 'note_vi is required.');

  if (noteEn.trim()) {
    checkTextRules(ctx, file, line, 'note_en', noteEn, 'en');
    checkLatinProse(ctx, file, line, 'note_en', noteEn, 2, 4, 25);
  }
  if (noteJa.trim()) {
    checkTextRules(ctx, file, line, 'note_ja', noteJa, 'ja');
    checkJaProse(ctx, file, line, 'note_ja', noteJa, 2, 4);
  }
  if (noteVi.trim()) {
    checkTextRules(ctx, file, line, 'note_vi', noteVi, 'vi');
    checkLatinProse(ctx, file, line, 'note_vi', noteVi, 2, 4, 25);
  }
  if (!URL_RE.test(fields['source_url']!)) {
    addError(ctx, file, line, `Invalid source_url "${fields['source_url']}".`);
  }
}

export function validateJockeys(ctx: ValidationContext, dataDir: string): JockeysResult {
  const result: JockeysResult = {
    rowCount: 0,
    jockeySlugs: new Set<string>(),
    countByCountry: { US: 0, JP: 0 },
  };
  const csv = loadCsv(ctx, dataDir, 'jockeys.csv', JOCKEYS_HEADERS);
  if (!csv) return result;

  result.rowCount = csv.rows.length;
  for (const { line, fields } of csv.rows) {
    validateJockeyRow(ctx, line, fields, result);
  }
  if ((result.countByCountry['US'] ?? 0) < 8) {
    addError(ctx, 'jockeys.csv', null, `Need at least 8 US jockeys, found ${result.countByCountry['US']}.`);
  }
  if ((result.countByCountry['JP'] ?? 0) < 8) {
    addError(ctx, 'jockeys.csv', null, `Need at least 8 JP jockeys, found ${result.countByCountry['JP']}.`);
  }
  return result;
}
