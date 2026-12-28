import type { ValidationContext } from './csv-reader.ts';
import { addError, loadCsv } from './csv-reader.ts';
import { YEAR_RE, checkTextRules } from './prose-rules.ts';

export const HORSE_TITLES_HEADERS = ['horse_slug', 'title_en', 'title_ja', 'title_vi', 'year'];

export function validateHorseTitles(
  ctx: ValidationContext,
  dataDir: string,
  horseSlugs: Set<string>,
  horseWins: Map<string, number>,
): number {
  const file = 'horse-titles.csv';
  const csv = loadCsv(ctx, dataDir, file, HORSE_TITLES_HEADERS);
  if (!csv) return 0;

  const titleKeys = new Set<string>();
  const titledHorses = new Set<string>();

  for (const { line, fields } of csv.rows) {
    const horseSlug = fields['horse_slug']!;
    const titleEn = fields['title_en']!;
    const titleJa = fields['title_ja']!;
    const titleVi = fields['title_vi']!;
    const year = fields['year']!;

    if (!horseSlugs.has(horseSlug)) {
      addError(ctx, file, line, `Unknown horse_slug "${horseSlug}".`);
    } else {
      titledHorses.add(horseSlug);
    }

    if (!titleEn.trim()) addError(ctx, file, line, 'title_en is required.');
    if (!titleJa.trim()) addError(ctx, file, line, 'title_ja is required.');
    if (!titleVi.trim()) addError(ctx, file, line, 'title_vi is required.');

    checkTextRules(ctx, file, line, 'title_en', titleEn, 'en');
    checkTextRules(ctx, file, line, 'title_ja', titleJa, 'ja');
    checkTextRules(ctx, file, line, 'title_vi', titleVi, 'vi');

    if (!YEAR_RE.test(year)) {
      addError(ctx, file, line, `Invalid year "${year}".`);
    }
    const key = `${horseSlug}\0${titleEn}\0${year}`;
    if (titleKeys.has(key)) {
      addError(ctx, file, line, `Duplicate (horse_slug, title_en, year): (${horseSlug}, ${titleEn}, ${year}).`);
    } else {
      titleKeys.add(key);
    }
  }

  for (const [slug, wins] of horseWins.entries()) {
    if (wins > 0 && !titledHorses.has(slug)) {
      addError(ctx, file, null, `Horse "${slug}" has ${wins} win(s) but no title in ${file}.`);
    }
  }

  return csv.rows.length;
}
