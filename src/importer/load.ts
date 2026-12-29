import fs from 'node:fs';
import path from 'node:path';
import { normalizeSearchText } from '@/db/text';
import { addOnRowSchema } from './add-ons-schema';
import { readCsvWithLines, type ParsedCsvRow } from './csv';
import { normalizeJapaneseRaceName } from './normalize-ja';
import { raceSeriesRowSchema } from './race-series';
import {
  SOURCE_GROUP_BY_FILENAME,
  VENUE_EVENT_FILENAMES,
  horseJockeyRowSchema,
  horseRowSchema,
  horseTitleRowSchema,
  jockeyRowSchema,
  raceRowSchema,
  venueEventRowSchema,
  venueRowSchema,
  type RaceRow,
} from './rows';
import type { LoadedImportData, LoadedSeasonFile, LoadedVenueEventFile } from './types';

function readOptionalFile(fullPath: string, relFile: string): string | null {
  if (!fs.existsSync(fullPath)) {
    return null;
  }
  const buf = fs.readFileSync(fullPath);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`${relFile}: lỗi giải mã UTF-8 (${message})`);
  }
}

function assertUnique<T>(
  rows: readonly ParsedCsvRow<T>[],
  file: string,
  keyOf: (row: T) => string,
  label: string,
): void {
  const seen = new Map<string, number>();
  const errors: string[] = [];
  for (const entry of rows) {
    const key = keyOf(entry.data);
    const prev = seen.get(key);
    if (prev !== undefined) {
      errors.push(`${file} dòng ${entry.line}: trùng ${label} "${key}" (đã gặp ở dòng ${prev})`);
    } else {
      seen.set(key, entry.line);
    }
  }
  if (errors.length > 0) {
    throw new Error(errors.join('\n'));
  }
}

function normalizeOptional(value: string | null): string | null {
  if (value === null) return null;
  const normalized = normalizeSearchText(value);
  return normalized.length === 0 ? null : normalized;
}

function normalizeRaceRows(rows: readonly ParsedCsvRow<RaceRow>[]): ParsedCsvRow<RaceRow>[] {
  return rows.map((entry) => ({
    line: entry.line,
    data: {
      ...entry.data,
      name_en: normalizeSearchText(entry.data.name_en),
      name_ja: entry.data.name_ja === null ? null : normalizeJapaneseRaceName(entry.data.name_ja),
      local_grade: normalizeOptional(entry.data.local_grade),
    },
  }));
}

function loadSeasonYearFiles(seasonsRoot: string, yearName: string): LoadedSeasonFile[] {
  const season = Number(yearName);
  const yearDir = path.join(seasonsRoot, yearName);
  if (fs.existsSync(path.join(yearDir, 'us-featured.csv'))) {
    throw new Error(
      `seasons/${yearName}/us-featured.csv: định dạng cũ đã bỏ; dùng us-graded.csv và us-listed.csv`,
    );
  }

  const seasonFiles: LoadedSeasonFile[] = [];
  const seenRaceSlugs = new Map<string, string>();
  const yearErrors: string[] = [];
  const filenames = Object.keys(SOURCE_GROUP_BY_FILENAME) as Array<
    keyof typeof SOURCE_GROUP_BY_FILENAME
  >;

  for (const filename of filenames) {
    const relFile = `seasons/${yearName}/${filename}`;
    const text = readOptionalFile(path.join(yearDir, filename), relFile);
    if (text === null) continue;
    const parsed = normalizeRaceRows(readCsvWithLines(text, raceRowSchema, relFile));

    for (const entry of parsed) {
      if (!entry.data.on_date.startsWith(`${yearName}-`)) {
        yearErrors.push(
          `${relFile} dòng ${entry.line}: on_date "${entry.data.on_date}" không thuộc mùa ${yearName}`,
        );
      }
      const prev = seenRaceSlugs.get(entry.data.slug);
      if (prev !== undefined) {
        yearErrors.push(
          `${relFile} dòng ${entry.line}: trùng slug giải "${entry.data.slug}" trong mùa ${yearName} (đã gặp ở ${prev})`,
        );
      } else {
        seenRaceSlugs.set(entry.data.slug, `${relFile} dòng ${entry.line}`);
      }
    }

    seasonFiles.push({
      file: relFile,
      season,
      sourceGroup: SOURCE_GROUP_BY_FILENAME[filename],
      rows: parsed,
    });
  }

  if (yearErrors.length > 0) {
    throw new Error(yearErrors.join('\n'));
  }
  return seasonFiles;
}

function loadSeasonFiles(dir: string): LoadedSeasonFile[] {
  const seasonsRoot = path.join(dir, 'seasons');
  if (!fs.existsSync(seasonsRoot) || !fs.statSync(seasonsRoot).isDirectory()) {
    return [];
  }

  const yearDirs = fs
    .readdirSync(seasonsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^\d{4}$/.test(d.name))
    .map((d) => d.name)
    .sort();

  const seasonFiles: LoadedSeasonFile[] = [];
  for (const yearName of yearDirs) {
    seasonFiles.push(...loadSeasonYearFiles(seasonsRoot, yearName));
  }
  return seasonFiles;
}

function loadVenueEventFiles(dir: string): LoadedVenueEventFile[] {
  const venueEventFiles: LoadedVenueEventFile[] = [];
  const seenEvents = new Map<string, string>();
  const eventDupErrors: string[] = [];

  for (const filename of VENUE_EVENT_FILENAMES) {
    const text = readOptionalFile(path.join(dir, filename), filename);
    if (text === null) continue;
    const rows = readCsvWithLines(text, venueEventRowSchema, filename);
    for (const entry of rows) {
      const key = `${entry.data.venue_slug}|${entry.data.year}|${entry.data.title_en}`;
      const prev = seenEvents.get(key);
      if (prev !== undefined) {
        eventDupErrors.push(`${filename} dòng ${entry.line}: trùng sự kiện "${key}" (đã gặp ở ${prev})`);
      } else {
        seenEvents.set(key, `${filename} dòng ${entry.line}`);
      }
    }
    venueEventFiles.push({ file: filename, rows });
  }

  if (eventDupErrors.length > 0) {
    throw new Error(eventDupErrors.join('\n'));
  }
  return venueEventFiles;
}

function loadNormalizedCsv<T>(
  dir: string,
  filename: string,
  schema: Parameters<typeof readCsvWithLines<T>>[1],
  transform: (row: T) => T,
  unique?: { keyOf: (row: T) => string; label: string },
): ParsedCsvRow<T>[] | null {
  const text = readOptionalFile(path.join(dir, filename), filename);
  if (text === null) return null;
  const rows = readCsvWithLines(text, schema, filename).map((e) => ({
    line: e.line,
    data: transform(e.data),
  }));
  if (unique) assertUnique(rows, filename, unique.keyOf, unique.label);
  return rows;
}

export function loadImportDir(dir: string): LoadedImportData {
  const venues = loadNormalizedCsv(
    dir,
    'venues.csv',
    venueRowSchema,
    (r) => ({ ...r, name_en: normalizeSearchText(r.name_en), name_ja: normalizeOptional(r.name_ja), region: normalizeSearchText(r.region) }),
    { keyOf: (r) => r.slug, label: 'slug' },
  );
  const seasonFiles = loadSeasonFiles(dir);
  const raceSeries = loadNormalizedCsv(
    dir,
    'race-series.csv',
    raceSeriesRowSchema,
    (r) => r,
    { keyOf: (r) => r.slug, label: 'slug giải' },
  );
  const horses = loadNormalizedCsv(
    dir,
    'horses.csv',
    horseRowSchema,
    (r) => ({ ...r, name: normalizeSearchText(r.name), name_ja: normalizeOptional(r.name_ja) }),
    { keyOf: (r) => r.slug, label: 'slug' },
  );
  const horseTitles = loadNormalizedCsv(
    dir,
    'horse-titles.csv',
    horseTitleRowSchema,
    (r) => r,
    { keyOf: (r) => `${r.horse_slug}|${r.title_en}|${r.year}`, label: 'danh hiệu' },
  );
  const jockeys = loadNormalizedCsv(
    dir,
    'jockeys.csv',
    jockeyRowSchema,
    (r) => ({ ...r, name: normalizeSearchText(r.name), name_ja: normalizeOptional(r.name_ja) }),
    { keyOf: (r) => r.slug, label: 'slug' },
  );
  const horseJockeys = loadNormalizedCsv(
    dir,
    'horse-jockeys.csv',
    horseJockeyRowSchema,
    (r) => r,
    { keyOf: (r) => `${r.horse_slug}|${r.jockey_slug}`, label: 'liên kết ngựa-nài' },
  );
  const venueEventFiles = loadVenueEventFiles(dir);
  const addOns = loadNormalizedCsv(
    dir,
    'add-ons.csv',
    addOnRowSchema,
    (r) => ({ ...r, name_en: normalizeSearchText(r.name_en) }),
    { keyOf: (r) => r.slug, label: 'slug dịch vụ thêm' },
  );
  if (addOns) assertUnique(addOns, 'add-ons.csv', (r) => `${r.kind}|${r.name_en}`, 'dịch vụ thêm');

  return { venues, seasonFiles, raceSeries, horses, horseTitles, jockeys, horseJockeys, venueEventFiles, addOns };
}
