import { parse } from 'csv-parse/sync';
import type { z } from 'zod';

export interface ParsedCsvRow<T> {
  line: number;
  data: T;
}

interface RecordScanResult {
  starts: number[];
  unclosedQuoteLine: number | null;
}

interface ScanState {
  starts: number[];
  line: number;
  atRecordStart: boolean;
  atFieldStart: boolean;
  inQuotes: boolean;
  quoteOpenLine: number | null;
}

function advanceNewline(text: string, index: number, ch: string, state: ScanState): number {
  if (ch === '\r' && text[index + 1] === '\n') {
    state.line++;
    return index + 1;
  }
  state.line++;
  return index;
}

function stepScan(text: string, index: number, state: ScanState): number {
  const ch = text[index]!;

  if (state.atRecordStart) {
    if (ch === '\r' || ch === '\n') {
      return advanceNewline(text, index, ch, state);
    }
    state.starts.push(state.line);
    state.atRecordStart = false;
    state.atFieldStart = true;
  }

  if (state.inQuotes) {
    if (ch === '"') {
      if (text[index + 1] === '"') {
        return index + 1;
      }
      state.inQuotes = false;
      state.quoteOpenLine = null;
    } else if (ch === '\r' || ch === '\n') {
      return advanceNewline(text, index, ch, state);
    }
    return index;
  }

  if (ch === '"' && state.atFieldStart) {
    state.inQuotes = true;
    state.quoteOpenLine = state.line;
    state.atFieldStart = false;
  } else if (ch === ',') {
    state.atFieldStart = true;
  } else if (ch === '\r' || ch === '\n') {
    const nextIdx = advanceNewline(text, index, ch, state);
    state.atRecordStart = true;
    state.atFieldStart = true;
    return nextIdx;
  } else {
    state.atFieldStart = false;
  }
  return index;
}

/**
 * Scans raw CSV text (without mutating line endings) to determine the 1-based
 * physical starting line number of every non-empty RFC 4180 record, plus the
 * starting line of an unclosed quote if any.
 */
function scanRecordLines(text: string): RecordScanResult {
  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const state: ScanState = {
    starts: [],
    line: 1,
    atRecordStart: true,
    atFieldStart: true,
    inQuotes: false,
    quoteOpenLine: null,
  };

  for (let i = start; i < text.length; i++) {
    i = stepScan(text, i, state);
  }

  return {
    starts: state.starts,
    unclosedQuoteLine: state.inQuotes ? state.quoteOpenLine : null,
  };
}

function formatIssue(issue: z.core.$ZodIssue): string {
  const pathText = issue.path.length > 0 ? `${issue.path.join('.')} ` : '';
  return `${pathText}${issue.message}`;
}

function parseRawRecords(text: string, file: string): string[][] {
  try {
    return parse(text, {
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
      throw new Error(
        `${file} dòng ${scan.unclosedQuoteLine}: lỗi cú pháp CSV (dấu ngoặc kép chưa đóng)`,
      );
    }
    const sanitized = message.replace(/\s+at line \d+/i, '');
    throw new Error(`${file}: lỗi cú pháp CSV (${sanitized})`);
  }
}

function validateHeaders(headers: readonly string[], headerLineNo: number, file: string): void {
  const headerErrors: string[] = [];
  const seenHeaders = new Set<string>();

  for (let i = 0; i < headers.length; i++) {
    const h = headers[i]!;
    if (h.trim().length === 0) {
      headerErrors.push(`${file} dòng ${headerLineNo}: tên cột thứ ${i + 1} đang trống`);
    } else if (seenHeaders.has(h)) {
      headerErrors.push(`${file} dòng ${headerLineNo}: cột trùng lặp "${h}"`);
    } else {
      seenHeaders.add(h);
    }
  }

  if (headerErrors.length > 0) {
    throw new Error(headerErrors.join('\n'));
  }
}

function parseValidatedRows<T>(
  parsed: readonly string[][],
  recordStartLines: readonly number[],
  headers: readonly string[],
  rowSchema: z.ZodType<T>,
  file: string,
): ParsedCsvRow<T>[] {
  const errors: string[] = [];
  const rows: ParsedCsvRow<T>[] = [];

  for (let i = 1; i < parsed.length; i++) {
    const record = parsed[i]!;
    const lineNo = recordStartLines[i]!;

    if (record.length !== headers.length) {
      errors.push(
        `${file} dòng ${lineNo}: số cột không khớp (có ${record.length}, cần ${headers.length})`,
      );
      continue;
    }

    const raw: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      raw[headers[c]!] = record[c]!;
    }

    const result = rowSchema.safeParse(raw);
    if (!result.success) {
      const details = result.error.issues.map(formatIssue).join('; ');
      errors.push(`${file} dòng ${lineNo}: ${details}`);
      continue;
    }

    rows.push({ line: lineNo, data: result.data });
  }

  if (errors.length > 0) {
    throw new Error(errors.join('\n'));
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
    throw new Error(
      `${file}: không khớp số bản ghi khi tính số dòng (${recordStartLines.length} != ${parsed.length})`,
    );
  }

  const headers = parsed[0]!;
  validateHeaders(headers, recordStartLines[0] ?? 1, file);
  return parseValidatedRows(parsed, recordStartLines, headers, rowSchema, file);
}

export function readCsv<T>(text: string, rowSchema: z.ZodType<T>, file: string): T[] {
  return readCsvWithLines(text, rowSchema, file).map((entry) => entry.data);
}
