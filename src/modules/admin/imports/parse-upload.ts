import { parse } from 'csv-parse/sync';
import type { z } from 'zod';
import { normalizeSearchText } from '@/db/text';
import { normalizeHeaderBom } from '@/importer/csv';
import { scanRecordLines, stripUnquotedBlankLines } from '@/importer/csv-scan';
import { escapeDisplaySnippet, validateRawCsvBytes } from '@/importer/csv-safety';
import type { ImporterIssue } from '@/importer/errors';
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
import { zodIssueToFieldIssue } from '@/importer/zod-issue-map';
import { getDatasetMeta, resolveDatasetFilename, type ImportDatasetType } from './datasets';
import { MAX_IMPORT_BYTES, MAX_IMPORT_ROWS, type ImportPreviewDisplayRow } from './types';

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
  errors: ImporterIssue[];
}

export type ParseUploadResult = ParsedUploadSuccess | ParsedUploadFailure;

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

function checkHeaderErrors(headers: readonly string[], schema: z.ZodType, file: string, headerLine: number): ImporterIssue[] {
  const issues: ImporterIssue[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < headers.length; i++) {
    const h = headers[i]!;
    if (h.trim().length === 0) {
      issues.push({ code: 'HEADER_EMPTY', file, line: headerLine, colIndex: i + 1 });
    } else if (seen.has(h)) {
      issues.push({ code: 'HEADER_DUPLICATE', file, line: headerLine, column: escapeDisplaySnippet(h, 64) });
    } else {
      seen.add(h);
    }
  }
  if ('shape' in schema && typeof schema.shape === 'object' && schema.shape !== null) {
    const shape = schema.shape as Record<string, z.ZodType>;
    for (const [key, fieldSchema] of Object.entries(shape)) {
      if (!seen.has(key) && !fieldSchema.safeParse(undefined).success) {
        issues.push({ code: 'HEADER_MISSING', file, line: headerLine, column: key });
      }
    }
    const def = (schema as { def?: { catchall?: { def?: { type?: string } } } }).def;
    if (def?.catchall?.def?.type === 'never') {
      for (const h of headers) {
        if (h.trim().length > 0 && !Object.hasOwn(shape, h)) {
          issues.push({ code: 'HEADER_UNKNOWN', file, line: headerLine, column: escapeDisplaySnippet(h, 64) });
        }
      }
    }
  }
  return issues;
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

function validateSingleRecord(
  type: ImportDatasetType,
  fileName: string,
  season: number | undefined,
  requiresSeason: boolean,
  lineNo: number,
  headers: readonly string[],
  recArr: readonly string[],
  schema: z.ZodType,
  seenKeys: Map<string, number>,
): { errors: ImporterIssue[] } | { ok: true; data: Record<string, unknown>; sample: ImportPreviewDisplayRow } {
  if (recArr.length !== headers.length) {
    return { errors: [{ code: 'ROW_COLUMN_COUNT', file: fileName, line: lineNo, found: recArr.length, expected: headers.length }] };
  }
  const raw: Record<string, string> = {};
  for (let c = 0; c < headers.length; c++) raw[headers[c]!] = recArr[c]!;
  const res = schema.safeParse(raw);
  if (!res.success) {
    return {
      errors: res.error.issues.map((issue) => {
        const col = issue.path.length > 0 ? String(issue.path[0]) : null;
        return {
          code: 'FIELD_VALIDATION',
          file: fileName,
          line: lineNo,
          column: col,
          fieldIssue: zodIssueToFieldIssue(issue),
          snippet: escapeDisplaySnippet(col ? raw[col] ?? '' : '', 100),
        };
      }),
    };
  }
  const normalized = normalizeParsedRecord(type, res.data as Record<string, unknown>);
  if (requiresSeason && season !== undefined && !String(normalized.on_date).startsWith(`${season}-`)) {
    return { errors: [{ code: 'SEASON_YEAR_MISMATCH', file: fileName, line: lineNo, onDate: escapeDisplaySnippet(String(normalized.on_date), 40), season }] };
  }
  const { key, label } = rowKeyAndLabel(type, normalized);
  const prevLine = seenKeys.get(key);
  if (prevLine !== undefined) {
    return { errors: [{ code: 'DUPLICATE_KEY', file: fileName, line: lineNo, key: escapeDisplaySnippet(key, 100), firstLine: prevLine }] };
  }
  seenKeys.set(key, lineNo);
  return { ok: true, data: normalized, sample: { line: lineNo, key: escapeDisplaySnippet(key, 100), label } };
}

function validateRecordsLoop(
  type: ImportDatasetType,
  fileName: string,
  season: number | undefined,
  parsed: readonly string[][],
  starts: readonly number[],
  headers: readonly string[],
  schema: z.ZodType,
) {
  const errors: ImporterIssue[] = [];
  const validRows: Array<{ line: number; data: Record<string, unknown> }> = [];
  const sampleRows: ImportPreviewDisplayRow[] = [];
  const seenKeys = new Map<string, number>();
  const requiresSeason = getDatasetMeta(type).requiresSeason;

  for (let i = 1; i < parsed.length; i++) {
    const lineNo = starts[i] ?? i + 1;
    const outcome = validateSingleRecord(type, fileName, season, requiresSeason, lineNo, headers, parsed[i]!, schema, seenKeys);
    if ('errors' in outcome) {
      errors.push(...outcome.errors);
      continue;
    }
    validRows.push({ line: lineNo, data: outcome.data });
    if (sampleRows.length < 20) sampleRows.push(outcome.sample);
  }
  return { errors, validRows, sampleRows };
}

function mapRawByteError(code: 'FILE_TOO_LARGE' | 'INVALID_UTF8' | 'BINARY_FILE' | 'EMPTY_FILE' | 'TOO_MANY_ROWS'): ImporterIssue {
  if (code === 'FILE_TOO_LARGE') return { code: 'FILE_TOO_LARGE', maxMb: Math.round(MAX_IMPORT_BYTES / (1024 * 1024)) };
  if (code === 'TOO_MANY_ROWS') return { code: 'TOO_MANY_ROWS', maxRows: MAX_IMPORT_ROWS };
  return { code };
}

export function parseCsvUploadBytes(
  bytes: Uint8Array,
  type: ImportDatasetType,
  season?: number,
): ParsedUploadSuccess | ParsedUploadFailure {
  const rawCheck = validateRawCsvBytes(bytes, { maxBytes: MAX_IMPORT_BYTES, maxRows: MAX_IMPORT_ROWS });
  if (!rawCheck.ok) {
    return { ok: false, errors: [mapRawByteError(rawCheck.error)] };
  }
  const fileName = resolveDatasetFilename(type, season);
  const cleaned = stripUnquotedBlankLines(rawCheck.text);
  let parsed: string[][];
  try {
    parsed = parse(cleaned, { bom: true, columns: false, record_delimiter: ['\r\n', '\n', '\r'], skip_empty_lines: true, relax_column_count: true }) as string[][];
  } catch {
    const scan = scanRecordLines(rawCheck.text);
    if (scan.unclosedQuoteLine !== null) {
      return { ok: false, errors: [{ code: 'CSV_UNCLOSED_QUOTE', file: fileName, line: scan.unclosedQuoteLine }] };
    }
    return { ok: false, errors: [{ code: 'CSV_SYNTAX', file: fileName, line: scan.invalidQuoteLine }] };
  }
  if (parsed.length === 0) return { ok: false, errors: [{ code: 'EMPTY_FILE' }] };
  const { starts } = scanRecordLines(rawCheck.text);
  if (starts.length !== parsed.length) {
    return { ok: false, errors: [{ code: 'CSV_LINE_COUNT_MISMATCH', file: fileName, scanned: starts.length, parsed: parsed.length }] };
  }
  const headers = normalizeHeaderBom(parsed[0]!);
  const schema = schemaForDataset(type);
  const headerErrors = checkHeaderErrors(headers, schema, fileName, starts[0] ?? 1);
  if (headerErrors.length > 0) return { ok: false, errors: headerErrors };
  if (parsed.length === 1) {
    return { ok: false, errors: [{ code: 'NO_DATA_ROWS', file: fileName }] };
  }
  const result = validateRecordsLoop(type, fileName, season, parsed, starts, headers, schema);
  if (result.errors.length > 0) return { ok: false, errors: result.errors };
  return {
    ok: true, fileName, normalizedText: rawCheck.text, rowCount: result.validRows.length,
    data: buildLoadedFromRows(type, season, result.validRows), sampleRows: result.sampleRows,
  };
}
