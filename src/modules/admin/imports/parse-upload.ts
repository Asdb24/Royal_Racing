import { parse } from 'csv-parse/sync';
import type { z } from 'zod';
import { normalizeSearchText } from '@/db/text';
import { scanRecordLines, stripUnquotedBlankLines } from '@/importer/csv-scan';
import { escapeDisplaySnippet, validateRawCsvBytes } from '@/importer/csv-safety';
import { normalizeJapaneseRaceName } from '@/importer/normalize-ja';
import { raceSeriesRowSchema } from '@/importer/race-series';
import {
  horseJockeyRowSchema,
  horseRowSchema,
  horseTitleRowSchema,
  jockeyRowSchema,
  raceRowSchema,
  venueEventRowSchema,
  venueRowSchema,
  type VenueEventFilename,
} from '@/importer/rows';
import type { LoadedImportData } from '@/importer/types';
import { getDatasetMeta, resolveDatasetFilename, type ImportDatasetType } from './datasets';
import { MAX_IMPORT_BYTES, MAX_IMPORT_ROWS, type ImportPreviewDisplayRow, type ImportRowError } from './types';

export interface ParsedUploadSuccess {
  ok: true;
  fileName: string;
  normalizedText: string;
  rowCount: number;
  data: LoadedImportData;
  sampleRows: ImportPreviewDisplayRow[];
}

export interface ParsedUploadFailure {
  ok: false;
  errors: ImportRowError[];
}

function emptyLoadedData(): LoadedImportData {
  return {
    venues: null, seasonFiles: [], raceSeries: null, horses: null,
    horseTitles: null, jockeys: null, horseJockeys: null, venueEventFiles: [],
  };
}

function schemaForDataset(type: ImportDatasetType): z.ZodType {
  const meta = getDatasetMeta(type);
  if (meta.requiresSeason) return raceRowSchema;
  switch (type) {
    case 'venues': return venueRowSchema;
    case 'horses': return horseRowSchema;
    case 'horse-titles': return horseTitleRowSchema;
    case 'jockeys': return jockeyRowSchema;
    case 'horse-jockeys': return horseJockeyRowSchema;
    case 'venue-events-jp':
    case 'venue-events-us': return venueEventRowSchema;
    case 'race-series': return raceSeriesRowSchema;
    default: return raceRowSchema;
  }
}

function fileError(code: ImportRowError['code'], message: string, fixHint: string): ParsedUploadFailure {
  return { ok: false, errors: [{ line: null, column: null, code, message, fixHint }] };
}

function checkHeaderErrors(headers: readonly string[], schema: z.ZodType, headerLine: number): ImportRowError[] {
  const errors: ImportRowError[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < headers.length; i++) {
    const h = headers[i]!;
    if (h.trim().length === 0) {
      errors.push({ line: headerLine, column: `col_${i + 1}`, code: 'HEADER_ERROR', message: `Column #${i + 1} header is empty`, fixHint: 'Give every header column a valid name from the template.' });
    } else if (seen.has(h)) {
      errors.push({ line: headerLine, column: escapeDisplaySnippet(h, 64), code: 'HEADER_ERROR', message: `Duplicate column "${escapeDisplaySnippet(h, 64)}"`, fixHint: 'Remove the duplicate column header.' });
    } else {
      seen.add(h);
    }
  }
  if ('shape' in schema && typeof schema.shape === 'object' && schema.shape !== null) {
    const shape = schema.shape as Record<string, z.ZodType>;
    for (const [key, fieldSchema] of Object.entries(shape)) {
      if (!seen.has(key) && !fieldSchema.safeParse(undefined).success) {
        errors.push({ line: headerLine, column: key, code: 'HEADER_ERROR', message: `Missing required column "${key}"`, fixHint: `Add the "${key}" column from the sample template.` });
      }
    }
    const def = (schema as { def?: { catchall?: { def?: { type?: string } } } }).def;
    if (def?.catchall?.def?.type === 'never') {
      for (const h of headers) {
        if (h.trim().length > 0 && !Object.hasOwn(shape, h)) {
          errors.push({ line: headerLine, column: escapeDisplaySnippet(h, 64), code: 'HEADER_ERROR', message: `Unknown column "${escapeDisplaySnippet(h, 64)}"`, fixHint: 'Remove extra columns not listed in the template.' });
        }
      }
    }
  }
  return errors;
}

function rowKeyAndLabel(type: ImportDatasetType, rec: Record<string, unknown>): { key: string; label: string } {
  if (type === 'horse-titles') return { key: `${String(rec.horse_slug)}|${String(rec.title_en)}|${String(rec.year)}`, label: escapeDisplaySnippet(`${String(rec.horse_slug)}: ${String(rec.title_en)}`) };
  if (type === 'horse-jockeys') return { key: `${String(rec.horse_slug)}|${String(rec.jockey_slug)}`, label: escapeDisplaySnippet(`${String(rec.horse_slug)} / ${String(rec.jockey_slug)}`) };
  if (type === 'venue-events-jp' || type === 'venue-events-us') return { key: `${String(rec.venue_slug)}|${String(rec.year)}|${String(rec.title_en)}`, label: escapeDisplaySnippet(`${String(rec.year)} ${String(rec.title_en)}`) };
  return { key: String(rec.slug ?? ''), label: escapeDisplaySnippet(String(rec.name_en ?? rec.name ?? rec.slug ?? '')) };
}

function normalizeParsedRecord(type: ImportDatasetType, rec: Record<string, unknown>): Record<string, unknown> {
  const meta = getDatasetMeta(type);
  if (meta.requiresSeason) {
    return {
      ...rec,
      name_en: normalizeSearchText(String(rec.name_en)),
      name_ja: rec.name_ja === null ? null : normalizeJapaneseRaceName(String(rec.name_ja)),
      local_grade: rec.local_grade === null ? null : (normalizeSearchText(String(rec.local_grade)) || null),
    };
  }
  if (type === 'venues') {
    const ja = rec.name_ja === null ? null : normalizeSearchText(String(rec.name_ja));
    return { ...rec, name_en: normalizeSearchText(String(rec.name_en)), name_ja: ja && ja.length > 0 ? ja : null, region: normalizeSearchText(String(rec.region)) };
  }
  if (type === 'horses' || type === 'jockeys') {
    const ja = rec.name_ja === null ? null : normalizeSearchText(String(rec.name_ja));
    return { ...rec, name: normalizeSearchText(String(rec.name)), name_ja: ja && ja.length > 0 ? ja : null };
  }
  return rec;
}

function buildLoadedFromRows(type: ImportDatasetType, season: number | undefined, rows: Array<{ line: number; data: Record<string, unknown> }>): LoadedImportData {
  const base = emptyLoadedData();
  const meta = getDatasetMeta(type);
  const fileName = resolveDatasetFilename(type, season);
  if (meta.requiresSeason && meta.sourceGroup && season !== undefined) {
    base.seasonFiles = [{ file: fileName, season, sourceGroup: meta.sourceGroup, rows: rows as LoadedImportData['seasonFiles'][number]['rows'] }];
    return base;
  }
  if (type === 'venues') base.venues = rows as LoadedImportData['venues'];
  else if (type === 'horses') base.horses = rows as LoadedImportData['horses'];
  else if (type === 'horse-titles') base.horseTitles = rows as LoadedImportData['horseTitles'];
  else if (type === 'jockeys') base.jockeys = rows as LoadedImportData['jockeys'];
  else if (type === 'horse-jockeys') base.horseJockeys = rows as LoadedImportData['horseJockeys'];
  else if (type === 'race-series') base.raceSeries = rows as LoadedImportData['raceSeries'];
  else if (type === 'venue-events-jp' || type === 'venue-events-us') {
    base.venueEventFiles = [{ file: fileName as VenueEventFilename, rows: rows as LoadedImportData['venueEventFiles'][number]['rows'] }];
  }
  return base;
}

function validateRecordsLoop(
  type: ImportDatasetType,
  season: number | undefined,
  parsed: readonly string[][],
  starts: readonly number[],
  headers: readonly string[],
  schema: z.ZodType,
) {
  const errors: ImportRowError[] = [];
  const validRows: Array<{ line: number; data: Record<string, unknown> }> = [];
  const sampleRows: ImportPreviewDisplayRow[] = [];
  const seenKeys = new Map<string, number>();
  const requiresSeason = getDatasetMeta(type).requiresSeason;

  for (let i = 1; i < parsed.length; i++) {
    const recArr = parsed[i]!;
    const lineNo = starts[i] ?? i + 1;
    if (recArr.length !== headers.length) {
      errors.push({ line: lineNo, column: null, code: 'ROW_VALIDATION', message: `Expected ${headers.length} columns but found ${recArr.length}`, fixHint: 'Check commas and quotes on this line so every column matches the header.' });
      continue;
    }
    const raw: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) raw[headers[c]!] = recArr[c]!;
    const res = schema.safeParse(raw);
    if (!res.success) {
      for (const issue of res.error.issues) {
        const col = issue.path.length > 0 ? String(issue.path[0]) : null;
        const rawVal = col ? raw[col] ?? '' : '';
        errors.push({ line: lineNo, column: col, code: 'ROW_VALIDATION', message: issue.message, fixHint: 'Fix the cell value to match the column guide format.', snippet: escapeDisplaySnippet(rawVal, 100) });
      }
      continue;
    }
    const normalized = normalizeParsedRecord(type, res.data as Record<string, unknown>);
    if (requiresSeason && season !== undefined && !String(normalized.on_date).startsWith(`${season}-`)) {
      errors.push({ line: lineNo, column: 'on_date', code: 'ROW_VALIDATION', message: `on_date "${escapeDisplaySnippet(String(normalized.on_date))}" is not in season ${season}`, fixHint: `Use a YYYY-MM-DD date inside ${season}.` });
      continue;
    }
    const { key, label } = rowKeyAndLabel(type, normalized);
    const prevLine = seenKeys.get(key);
    if (prevLine !== undefined) {
      errors.push({ line: lineNo, column: null, code: 'DUPLICATE_KEY', message: `Duplicate key "${escapeDisplaySnippet(key, 100)}" (first seen on line ${prevLine})`, fixHint: 'Keep only one row with this unique key.' });
      continue;
    }
    seenKeys.set(key, lineNo);
    validRows.push({ line: lineNo, data: normalized });
    if (sampleRows.length < 20) sampleRows.push({ line: lineNo, key: escapeDisplaySnippet(key, 100), label });
  }
  return { errors, validRows, sampleRows };
}

export function parseCsvUploadBytes(
  bytes: Uint8Array,
  type: ImportDatasetType,
  season?: number,
): ParsedUploadSuccess | ParsedUploadFailure {
  const rawCheck = validateRawCsvBytes(bytes, { maxBytes: MAX_IMPORT_BYTES, maxRows: MAX_IMPORT_ROWS });
  if (!rawCheck.ok) {
    const hints: Record<typeof rawCheck.error, [string, string]> = {
      EMPTY_FILE: ['File is empty.', 'Upload a UTF-8 CSV file with a header and at least one row.'],
      FILE_TOO_LARGE: [`File exceeds ${Math.round(MAX_IMPORT_BYTES / (1024 * 1024))} MB limit.`, 'Split the CSV into smaller files under 5 MB.'],
      INVALID_UTF8: ['File is not valid UTF-8 text.', 'Export or save the CSV with UTF-8 encoding.'],
      BINARY_FILE: ['File contains binary or control characters.', 'Upload a plain text UTF-8 CSV without NUL or binary bytes.'],
      TOO_MANY_ROWS: [`File exceeds ${MAX_IMPORT_ROWS} data rows.`, 'Split the CSV into batches of 5,000 rows or fewer.'],
    };
    const [message, fixHint] = hints[rawCheck.error];
    return fileError(rawCheck.error, message, fixHint);
  }
  const fileName = resolveDatasetFilename(type, season);
  const cleaned = stripUnquotedBlankLines(rawCheck.text);
  let parsed: string[][];
  try {
    parsed = parse(cleaned, { bom: true, columns: false, record_delimiter: ['\r\n', '\n', '\r'], skip_empty_lines: true, relax_column_count: true }) as string[][];
  } catch (err) {
    const scan = scanRecordLines(rawCheck.text);
    const line = scan.unclosedQuoteLine ?? scan.invalidQuoteLine;
    return { ok: false, errors: [{ line, column: null, code: 'CSV_SYNTAX', message: escapeDisplaySnippet(err instanceof Error ? err.message : String(err), 200), fixHint: 'Close every double quote and escape embedded quotes as "".' }] };
  }
  if (parsed.length === 0) return fileError('EMPTY_FILE', 'File has no header row.', 'Download and use the sample CSV template.');
  const { starts } = scanRecordLines(rawCheck.text);
  const headers = parsed[0]!;
  const schema = schemaForDataset(type);
  const headerErrors = checkHeaderErrors(headers, schema, starts[0] ?? 1);
  if (headerErrors.length > 0) return { ok: false, errors: headerErrors };
  const result = validateRecordsLoop(type, season, parsed, starts, headers, schema);
  if (result.errors.length > 0) return { ok: false, errors: result.errors };
  return {
    ok: true, fileName, normalizedText: rawCheck.text, rowCount: result.validRows.length,
    data: buildLoadedFromRows(type, season, result.validRows), sampleRows: result.sampleRows,
  };
}
