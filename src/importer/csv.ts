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

/**
 * Scans raw CSV text (without mutating line endings) to determine the 1-based
 * physical starting line number of every non-empty RFC 4180 record, plus the
 * starting line of an unclosed quote if any.
 * Handles UTF-8 BOM, LF, CRLF, CR, and mixed line endings both between records
 * and inside quoted fields.
 */
function scanRecordLines(text: string): RecordScanResult {
  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const starts: number[] = [];
  let line = 1;
  let atRecordStart = true;
  let atFieldStart = true;
  let inQuotes = false;
  let quoteOpenLine: number | null = null;

  for (let i = start; i < text.length; i++) {
    const ch = text[i]!;

    if (atRecordStart) {
      if (ch === '\r') {
        if (text[i + 1] === '\n') i++;
        line++;
        continue;
      }
      if (ch === '\n') {
        line++;
        continue;
      }
      starts.push(line);
      atRecordStart = false;
      atFieldStart = true;
    }

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          i++;
        } else {
          inQuotes = false;
          quoteOpenLine = null;
        }
      } else if (ch === '\r') {
        if (text[i + 1] === '\n') i++;
        line++;
      } else if (ch === '\n') {
        line++;
      }
      continue;
    }

    if (ch === '"' && atFieldStart) {
      inQuotes = true;
      quoteOpenLine = line;
      atFieldStart = false;
    } else if (ch === ',') {
      atFieldStart = true;
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      line++;
      atRecordStart = true;
      atFieldStart = true;
    } else if (ch === '\n') {
      line++;
      atRecordStart = true;
      atFieldStart = true;
    } else {
      atFieldStart = false;
    }
  }

  return { starts, unclosedQuoteLine: inQuotes ? quoteOpenLine : null };
}

function formatIssue(issue: z.core.$ZodIssue): string {
  const pathText = issue.path.length > 0 ? `${issue.path.join('.')} ` : '';
  return `${pathText}${issue.message}`;
}

export function readCsvWithLines<T>(
  text: string,
  rowSchema: z.ZodType<T>,
  file: string,
): ParsedCsvRow<T>[] {
  let parsed: string[][];
  try {
    parsed = parse(text, {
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
  const headerLineNo = recordStartLines[0] ?? 1;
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

export function readCsv<T>(text: string, rowSchema: z.ZodType<T>, file: string): T[] {
  return readCsvWithLines(text, rowSchema, file).map((entry) => entry.data);
}
