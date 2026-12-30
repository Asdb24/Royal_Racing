import fs from 'node:fs';
import path from 'node:path';
import { normalizeSearchText } from '@/db/text';
import { addOnRowSchema } from './add-ons-schema';
import { readCsvWithLines, type ParsedCsvRow } from './csv';
import type { ImporterIssue } from './errors';
import { throwImporterIssues } from './format-vi';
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
    throwImporterIssues([{ code: 'INVALID_UTF8', file: relFile, detail: message }]);
  }
}

function assertUnique<T>(
  rows: readonly ParsedCsvRow<T>[],
  file: string,
  keyOf: (row: T) => string,
): void {
  const seen = new Map<string, number>();
  const issues: ImporterIssue[] = [];
  for (const entry of rows) {
    const key = keyOf(entry.data);
    const prev = seen.get(key);
    if (prev !== undefined) {
      issues.push({ code: 'DUPLICATE_KEY', file, line: entry.line, key, firstLine: prev });
    } else {
      seen.set(key, entry.line);
    }
  }
  if (issues.length > 0) {
    throwImporterIssues(issues);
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
  const seenRaceSlugs = new Map<string, { file: string; line: number }>();
  const yearIssues: ImporterIssue[] = [];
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
        yearIssues.push({ code: 'SEASON_YEAR_MISMATCH', file: relFile, line: entry.line, onDate: entry.data.on_date, season });
      }
      const prev = seenRaceSlugs.get(entry.data.slug);
      if (prev !== undefined) {
        yearIssues.push({
          code: 'DUPLICATE_KEY', file: relFile, line: entry.line, key: entry.data.slug,
          firstLine: prev.line, firstFile: prev.file,
        });
      } else {
        seenRaceSlugs.set(entry.data.slug, { file: relFile, line: entry.line });
      }
    }

    seasonFiles.push({
      file: relFile,
      season,
      sourceGroup: SOURCE_GROUP_BY_FILENAME[filename],
      rows: parsed,
    });
  }

  if (yearIssues.length > 0) {
    throwImporterIssues(yearIssues);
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
  const seenEvents = new Map<string, { file: string; line: number }>();
  const eventDupIssues: ImporterIssue[] = [];

  for (const filename of VENUE_EVENT_FILENAMES) {
    const text = readOptionalFile(path.join(dir, filename), filename);
    if (text === null) continue;
    const rows = readCsvWithLines(text, venueEventRowSchema, filename);
    for (const entry of rows) {
      const key = `${entry.data.venue_slug}|${entry.data.year}|${entry.data.title_en}`;
      const prev = seenEvents.get(key);
      if (prev !== undefined) {
        eventDupIssues.push({
          code: 'DUPLICATE_KEY', file: filename, line: entry.line, key,
          firstLine: prev.line, firstFile: prev.file,
        });
      } else {
        seenEvents.set(key, { file: filename, line: entry.line });
      }
    }
    venueEventFiles.push({ file: filename, rows });
  }

  if (eventDupIssues.length > 0) {
    throwImporterIssues(eventDupIssues);
  }
  return venueEventFiles;
}

function loadNormalizedCsv<T>(
  dir: string,
  filename: string,
  schema: Parameters<typeof readCsvWithLines<T>>[1],
  transform: (row: T) => T,
  uniqueKeyOf?: (row: T) => string,
): ParsedCsvRow<T>[] | null {
  const text = readOptionalFile(path.join(dir, filename), filename);
  if (text === null) return null;
  const rows = readCsvWithLines(text, schema, filename).map((e) => ({
    line: e.line,
    data: transform(e.data),
  }));
  if (uniqueKeyOf) assertUnique(rows, filename, uniqueKeyOf);
  return rows;
}

export function loadImportDir(dir: string): LoadedImportData {
  const venues = loadNormalizedCsv(
    dir,
    'venues.csv',
    venueRowSchema,
    (r) => ({ ...r, name_en: normalizeSearchText(r.name_en), name_ja: normalizeOptional(r.name_ja), region: normalizeSearchText(r.region) }),
    (r) => r.slug,
  );
  const seasonFiles = loadSeasonFiles(dir);
  const raceSeries = loadNormalizedCsv(dir, 'race-series.csv', raceSeriesRowSchema, (r) => r, (r) => r.slug);
  const horses = loadNormalizedCsv(
    dir,
    'horses.csv',
    horseRowSchema,
    (r) => ({ ...r, name: normalizeSearchText(r.name), name_ja: normalizeOptional(r.name_ja) }),
    (r) => r.slug,
  );
  const horseTitles = loadNormalizedCsv(
    dir,
    'horse-titles.csv',
    horseTitleRowSchema,
    (r) => r,
    (r) => `${r.horse_slug}|${r.title_en}|${r.year}`,
  );
  const jockeys = loadNormalizedCsv(
    dir,
    'jockeys.csv',
    jockeyRowSchema,
    (r) => ({ ...r, name: normalizeSearchText(r.name), name_ja: normalizeOptional(r.name_ja) }),
    (r) => r.slug,
  );
  const horseJockeys = loadNormalizedCsv(
    dir,
    'horse-jockeys.csv',
    horseJockeyRowSchema,
    (r) => r,
    (r) => `${r.horse_slug}|${r.jockey_slug}`,
  );
  const venueEventFiles = loadVenueEventFiles(dir);
  const addOns = loadNormalizedCsv(
    dir,
    'add-ons.csv',
    addOnRowSchema,
    (r) => ({ ...r, name_en: normalizeSearchText(r.name_en) }),
    (r) => r.slug,
  );
  if (addOns) assertUnique(addOns, 'add-ons.csv', (r) => `${r.kind}|${r.name_en}`);

  return { venues, seasonFiles, raceSeries, horses, horseTitles, jockeys, horseJockeys, venueEventFiles, addOns };
}
