import type { ValidationContext } from './csv-reader.ts';
import { addError, loadCsv } from './csv-reader.ts';

export const HORSE_JOCKEYS_HEADERS = ['horse_slug', 'jockey_slug'];

export function validateHorseJockeys(
  ctx: ValidationContext,
  dataDir: string,
  horseSlugs: Set<string>,
  jockeySlugs: Set<string>,
): number {
  const file = 'horse-jockeys.csv';
  const csv = loadCsv(ctx, dataDir, file, HORSE_JOCKEYS_HEADERS);

  const hjKeys = new Set<string>();
  const horsesWithJockey = new Set<string>();
  const jockeysWithHorse = new Set<string>();

  if (csv) {
    for (const { line, fields } of csv.rows) {
      const h = fields['horse_slug']!;
      const j = fields['jockey_slug']!;
      if (!horseSlugs.has(h)) addError(ctx, file, line, `Unknown horse_slug "${h}".`);
      if (!jockeySlugs.has(j)) addError(ctx, file, line, `Unknown jockey_slug "${j}".`);
      const key = `${h}\0${j}`;
      if (hjKeys.has(key)) {
        addError(ctx, file, line, `Duplicate pair (${h}, ${j}).`);
      } else {
        hjKeys.add(key);
        horsesWithJockey.add(h);
        jockeysWithHorse.add(j);
      }
    }
  }

  for (const h of horseSlugs) {
    if (!horsesWithJockey.has(h)) addError(ctx, file, null, `Horse "${h}" has no linked jockey.`);
  }
  for (const j of jockeySlugs) {
    if (!jockeysWithHorse.has(j)) addError(ctx, file, null, `Jockey "${j}" has no linked horse.`);
  }
  if (!jockeysWithHorse.has('irad-ortiz-jr')) {
    addError(ctx, file, null, 'Jockey "irad-ortiz-jr" must have at least one linked horse.');
  }

  return csv?.rows.length ?? 0;
}
