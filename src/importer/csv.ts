import { parse } from 'csv-parse/sync';
import type { z } from 'zod';
import { scanRecordLines, stripUnquotedBlankLines } from './csv-scan';
import type { ImporterIssue } from './errors';
import { throwImporterIssues } from './format-vi';
import { zodIssueToFieldIssue } from './zod-issue-map';

export interface ParsedCsvRow<T> {
  line: number;
  data: T;
}

function parseRawRecords(text: string, file: string): string[][] {
  const cleaned = stripUnquotedBlankLines(text);
  try {
    return parse(cleaned, {
      bom: true,
      columns: false,
      record_delimiter: ['\r\n', '\n', '\r'],
      skip_empty_lines: true,
      relax_column_count: true,
    }) as string[][];
  } catch (err: unknown) {
    const scan = scanRecordLines(text);
    const message = err instanceof Error ? err.message : String(err);
    if (scan.unclosedQuoteLine !== null) {
      throwImporterIssues([{ code: 'CSV_UNCLOSED_QUOTE', file, line: scan.unclosedQuoteLine }]);
    }
    const sanitized = message.replace(/\s+at line \d+/i, '');
    const lineMatch = /at line (\d+)/i.exec(message);
    const csvErrLines =
      typeof err === 'object' && err !== null && 'lines' in err && typeof err.lines === 'number'
        ? err.lines
        : null;
    const lineNo = scan.invalidQuoteLine ?? (lineMatch ? Number(lineMatch[1]) : csvErrLines);
    throwImporterIssues([{ code: 'CSV_SYNTAX', file, line: lineNo, detail: sanitized }]);
  }
}

export function normalizeHeaderBom(headers: string[]): string[] {
  if (headers.length > 0 && headers[0]!.startsWith('\uFEFF')) {
    return [headers[0]!.slice(1), ...headers.slice(1)];
  }
  return headers;
}

function validateHeaders<T>(
  headers: readonly string[],
  headerLineNo: number,
  file: string,
  rowSchema: z.ZodType<T>,
): void {
  const headerIssues: ImporterIssue[] = [];
  const seenHeaders = new Set<string>();

  for (let i = 0; i < headers.length; i++) {
    const h = headers[i]!;
    if (h.trim().length === 0) {
      headerIssues.push({ code: 'HEADER_EMPTY', file, line: headerLineNo, colIndex: i + 1 });
    } else if (seenHeaders.has(h)) {
      headerIssues.push({ code: 'HEADER_DUPLICATE', file, line: headerLineNo, column: h });
    } else {
      seenHeaders.add(h);
    }
  }

  if ('shape' in rowSchema && typeof rowSchema.shape === 'object' && rowSchema.shape !== null) {
    const shape = rowSchema.shape as Record<string, z.ZodType>;
    for (const [key, fieldSchema] of Object.entries(shape)) {
      if (!seenHeaders.has(key) && !fieldSchema.safeParse(undefined).success) {
        headerIssues.push({ code: 'HEADER_MISSING', file, line: headerLineNo, column: key });
      }
    }
    const def = (rowSchema as { def?: { catchall?: { def?: { type?: string } } } }).def;
    if (def?.catchall?.def?.type === 'never') {
      for (const h of headers) {
        if (h.trim().length > 0 && !Object.hasOwn(shape, h)) {
          headerIssues.push({ code: 'HEADER_UNKNOWN', file, line: headerLineNo, column: h });
        }
      }
    }
  }

  if (headerIssues.length > 0) {
    throwImporterIssues(headerIssues);
  }
}

function parseValidatedRows<T>(
  parsed: readonly string[][],
  recordStartLines: readonly number[],
  headers: readonly string[],
  rowSchema: z.ZodType<T>,
  file: string,
): ParsedCsvRow<T>[] {
  const issues: ImporterIssue[] = [];
  const rows: ParsedCsvRow<T>[] = [];

  for (let i = 1; i < parsed.length; i++) {
    const record = parsed[i]!;
    const lineNo = recordStartLines[i]!;

    if (record.length !== headers.length) {
      issues.push({ code: 'ROW_COLUMN_COUNT', file, line: lineNo, found: record.length, expected: headers.length });
      continue;
    }

    const raw: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      raw[headers[c]!] = record[c]!;
    }

    const result = rowSchema.safeParse(raw);
    if (!result.success) {
      for (const issue of result.error.issues) {
        const col = issue.path.length > 0 ? String(issue.path[0]) : null;
        issues.push({
          code: 'FIELD_VALIDATION',
          file,
          line: lineNo,
          column: col,
          fieldIssue: zodIssueToFieldIssue(issue),
        });
      }
      continue;
    }

    rows.push({ line: lineNo, data: result.data });
  }

  if (issues.length > 0) {
    throwImporterIssues(issues);
  }

  return rows;
}

export function readCsvWithLines<T>(
  text: string,
  rowSchema: z.ZodType<T>,
  file: string,
): ParsedCsvRow<T>[] {
  const parsed = parseRawRecords(text, file);
  if (parsed.length === 0) {
    return [];
  }

  const { starts: recordStartLines } = scanRecordLines(text);
  if (recordStartLines.length !== parsed.length) {
    throwImporterIssues([{ code: 'CSV_LINE_COUNT_MISMATCH', file, scanned: recordStartLines.length, parsed: parsed.length }]);
  }

  const headers = normalizeHeaderBom(parsed[0]!);
  validateHeaders(headers, recordStartLines[0] ?? 1, file, rowSchema);
  return parseValidatedRows(parsed, recordStartLines, headers, rowSchema, file);
}

export function readCsv<T>(text: string, rowSchema: z.ZodType<T>, file: string): T[] {
  return readCsvWithLines(text, rowSchema, file).map((entry) => entry.data);
}
