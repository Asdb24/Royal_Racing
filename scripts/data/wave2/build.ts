import fs from 'node:fs';
import path from 'node:path';
import { projectTentative2027, readStrictCsv, toSlug, writeStrictCsv } from './csv-utils.ts';
import {
  WAVE2_RACE_HEADERS,
  type CuratedDatasetFile,
  type CuratedRaceInput,
  type Wave2Group,
  type Wave2RaceRow,
} from './types.ts';

const WAVE1_FILES = [
  'data/seasons/2027/jra-graded.csv',
  'data/seasons/2027/jra-listed.csv',
  'data/seasons/2027/nar-dirt.csv',
  'data/seasons/2027/us-graded.csv',
  'data/seasons/2027/us-listed.csv',
];

const GROUP_SOURCES: Record<Wave2Group, string[]> = {
  'nar-local': ['nar-east.json', 'nar-west.json'],
  banei: ['banei.json'],
  'us-harness': ['us-harness.json'],
};

const OUT_FILES: Record<Wave2Group, string> = {
  'nar-local': 'data/seasons/2027/nar-local.csv',
  banei: 'data/seasons/2027/banei.csv',
  'us-harness': 'data/seasons/2027/us-harness.csv',
};

function loadWave1Slugs(): Set<string> {
  const slugs = new Set<string>();
  for (const file of WAVE1_FILES) {
    const { rows } = readStrictCsv(path.resolve(file));
    for (const r of rows) {
      if (r['slug']) slugs.add(r['slug']);
    }
  }
  return slugs;
}

function loadDataset(filename: string): CuratedDatasetFile {
  const fullPath = path.resolve('scripts/data/wave2/data', filename);
  const raw = fs.readFileSync(fullPath, 'utf8');
  return JSON.parse(raw) as CuratedDatasetFile;
}

function resolveOnDate(input: CuratedRaceInput, group: Wave2Group): string {
  if (input.on_date && input.on_date.trim() !== '') {
    return input.on_date.trim();
  }
  if (input.date_status === 'tentative' && input.base_date_2026) {
    const country = group === 'us-harness' ? 'US' : 'JP';
    return projectTentative2027(
      input.base_date_2026.trim(),
      country,
      input.holiday,
      input.holiday_offset,
    );
  }
  throw new Error(`Missing on_date (or base_date_2026 for tentative) on "${input.name_en}"`);
}

function toWave2Row(
  input: CuratedRaceInput,
  group: Wave2Group,
  usedSlugs: Set<string>,
): Wave2RaceRow {
  const baseSlug = (input.slug && input.slug.trim()) || toSlug(input.name_en);
  if (!baseSlug) throw new Error(`Could not derive slug for "${input.name_en}"`);

  const slug = baseSlug;
  if (usedSlugs.has(slug)) {
    throw new Error(`Slug collision detected for "${slug}" (${input.name_en} at ${input.venue_slug})`);
  }
  usedSlugs.add(slug);

  const onDate = resolveOnDate(input, group);
  return {
    slug,
    name_en: input.name_en.trim(),
    name_ja: (input.name_ja ?? '').trim(),
    venue_slug: input.venue_slug.trim(),
    on_date: onDate,
    date_status: input.date_status,
    grade: '',
    pending_grade: '',
    local_grade: group === 'us-harness' ? '' : (input.local_grade ?? '').trim(),
    surface: input.surface,
    distance_m: String(Math.round(input.distance_m)),
    obstacle: 'false',
    start_local: (input.start_local ?? '').trim(),
    source_url: input.source_url.trim(),
  };
}

function main(): void {
  const usedSlugs = loadWave1Slugs();
  const groups: Wave2Group[] = ['nar-local', 'banei', 'us-harness'];

  for (const group of groups) {
    const inputs: CuratedRaceInput[] = [];
    for (const file of GROUP_SOURCES[group]) {
      const ds = loadDataset(file);
      if (ds.group !== group) {
        throw new Error(`${file}: expected group "${group}", got "${ds.group}"`);
      }
      inputs.push(...ds.races);
    }

    const rows = inputs.map((item) => toWave2Row(item, group, usedSlugs));
    rows.sort(
      (a, b) =>
        a.on_date.localeCompare(b.on_date) ||
        a.venue_slug.localeCompare(b.venue_slug) ||
        a.slug.localeCompare(b.slug),
    );
    writeStrictCsv(OUT_FILES[group], WAVE2_RACE_HEADERS, rows);
    const confirmed = rows.filter((r) => r.date_status === 'confirmed').length;
    const tentative = rows.length - confirmed;
    console.log(`${OUT_FILES[group]}: ${rows.length} rows (${confirmed} confirmed, ${tentative} tentative)`);
  }
}

main();
