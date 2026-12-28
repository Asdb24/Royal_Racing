import path from 'node:path';
import { readStrictCsv } from './csv-utils.ts';
import { WAVE2_RACE_HEADERS, type VenueMeta, type Wave2Group } from './types.ts';
import { validateWave2Row } from './validate-rules.ts';

const WAVE1_FILES = [
  'data/seasons/2027/jra-graded.csv',
  'data/seasons/2027/jra-listed.csv',
  'data/seasons/2027/nar-dirt.csv',
  'data/seasons/2027/us-graded.csv',
  'data/seasons/2027/us-listed.csv',
];

const WAVE2_SPECS: Array<{ group: Wave2Group; file: string }> = [
  { group: 'nar-local', file: 'data/seasons/2027/nar-local.csv' },
  { group: 'banei', file: 'data/seasons/2027/banei.csv' },
  { group: 'us-harness', file: 'data/seasons/2027/us-harness.csv' },
];

function loadVenues(): Map<string, VenueMeta> {
  const { rows } = readStrictCsv(path.resolve('data/venues.csv'));
  const map = new Map<string, VenueMeta>();
  for (const r of rows) {
    const slug = r['slug'] ?? '';
    map.set(slug, {
      slug,
      name_en: r['name_en'] ?? '',
      country: r['country'] ?? '',
      region: r['region'] ?? '',
      timezone: r['timezone'] ?? '',
      surface: r['surface'] ?? '',
      discipline: r['discipline'] ?? '',
      organiser: r['organiser'] ?? '',
      status: r['status'] ?? '',
    });
  }
  return map;
}

function loadWave1State(): { seenSlugs: Map<string, string>; narDirtKeys: Set<string> } {
  const seenSlugs = new Map<string, string>();
  const narDirtKeys = new Set<string>();
  for (const file of WAVE1_FILES) {
    const { rows } = readStrictCsv(path.resolve(file));
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]!;
      const slug = r['slug'] ?? '';
      seenSlugs.set(slug, `${file}:${i + 2}`);
      if (file.endsWith('nar-dirt.csv')) {
        const nameNorm = (r['name_ja'] ?? '').normalize('NFKC');
        narDirtKeys.add(`${r['venue_slug']}|${r['on_date']}|${nameNorm}`);
        narDirtKeys.add(`${r['venue_slug']}|${nameNorm}`);
      }
    }
  }
  return { seenSlugs, narDirtKeys };
}

function printSummary(file: string, rows: Record<string, string>[]): void {
  const byVenue = new Map<string, number>();
  let confirmed = 0;
  let tentative = 0;
  for (const r of rows) {
    const v = r['venue_slug'] ?? '';
    byVenue.set(v, (byVenue.get(v) ?? 0) + 1);
    if (r['date_status'] === 'confirmed') confirmed++;
    else tentative++;
  }
  console.log(`\n${file}: ${rows.length} rows (${confirmed} confirmed, ${tentative} tentative)`);
  const sorted = Array.from(byVenue.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  for (const [venue, count] of sorted) {
    console.log(`  ${venue}: ${count}`);
  }
}

function checkDuplicateVenueDateNames(
  file: string,
  rows: Record<string, string>[],
): string[] {
  const seen = new Map<string, number>();
  const errors: string[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    const key = `${r['venue_slug']}|${r['on_date']}|${r['name_en']}`;
    const prev = seen.get(key);
    if (prev !== undefined) {
      errors.push(`${file}:${i + 2}: duplicate (venue, date, name_en) "${key}" (prev row ${prev})`);
    } else {
      seen.set(key, i + 2);
    }
  }
  return errors;
}

function main(): void {
  const venues = loadVenues();
  const { seenSlugs, narDirtKeys } = loadWave1State();
  const errors: string[] = [];

  for (const spec of WAVE2_SPECS) {
    const { headers, rows } = readStrictCsv(path.resolve(spec.file));
    const expected = [...WAVE2_RACE_HEADERS];
    if (headers.length !== expected.length || headers.some((h, idx) => h !== expected[idx])) {
      errors.push(`${spec.file}: header mismatch. Expected "${expected.join(',')}", got "${headers.join(',')}"`);
      continue;
    }
    for (let i = 0; i < rows.length; i++) {
      errors.push(
        ...validateWave2Row(rows[i]!, {
          group: spec.group,
          file: spec.file,
          rowNum: i + 2,
          venues,
          seenSlugs,
          narDirtKeys,
        }),
      );
    }
    errors.push(...checkDuplicateVenueDateNames(spec.file, rows));
    printSummary(spec.file, rows);
  }

  if (errors.length > 0) {
    console.error(`\nVALIDATION FAILED (${errors.length} error(s)):`);
    for (const err of errors) console.error(`  - ${err}`);
    process.exit(1);
  }
  console.log('\nVALIDATION PASSED: 0 errors.');
}

main();
