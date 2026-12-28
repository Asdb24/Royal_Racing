import { parse } from 'csv-parse/sync';
import type { z } from 'zod';
import { scanRecordLines, stripUnquotedBlankLines } from './csv-scan';

export interface ParsedCsvRow<T> {
  line: number;
  data: T;
}

function formatIssue(issue: z.core.$ZodIssue): string {
  const pathText = issue.path.length > 0 ? `${issue.path.join('.')} ` : '';
  return `${pathText}${issue.message}`;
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
      throw new Error(
        `${file} dòng ${scan.unclosedQuoteLine}: lỗi cú pháp CSV (dấu ngoặc kép chưa đóng)`,
      );
    }
    const sanitized = message.replace(/\s+at line \d+/i, '');
    const lineMatch = /at line (\d+)/i.exec(message);
    const csvErrLines =
      typeof err === 'object' && err !== null && 'lines' in err && typeof err.lines === 'number'
        ? err.lines
        : null;
    const lineNo = scan.invalidQuoteLine ?? (lineMatch ? Number(lineMatch[1]) : csvErrLines);
    const location = lineNo !== null ? `${file} dòng ${lineNo}` : file;
    throw new Error(`${location}: lỗi cú pháp CSV (${sanitized})`);
  }
}

function validateHeaders<T>(
  headers: readonly string[],
  headerLineNo: number,
  file: string,
  rowSchema: z.ZodType<T>,
): void {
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

  if ('shape' in rowSchema && typeof rowSchema.shape === 'object' && rowSchema.shape !== null) {
    const shape = rowSchema.shape as Record<string, z.ZodType>;
    for (const [key, fieldSchema] of Object.entries(shape)) {
      if (!seenHeaders.has(key) && !fieldSchema.safeParse(undefined).success) {
        headerErrors.push(`${file} dòng ${headerLineNo}: thiếu cột bắt buộc "${key}"`);
      }
    }
    const def = (rowSchema as { def?: { catchall?: { def?: { type?: string } } } }).def;
    if (def?.catchall?.def?.type === 'never') {
      for (const h of headers) {
        if (h.trim().length > 0 && !Object.hasOwn(shape, h)) {
          headerErrors.push(`${file} dòng ${headerLineNo}: cột không hợp lệ "${h}"`);
        }
      }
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
  validateHeaders(headers, recordStartLines[0] ?? 1, file, rowSchema);
  return parseValidatedRows(parsed, recordStartLines, headers, rowSchema, file);
}

export function readCsv<T>(text: string, rowSchema: z.ZodType<T>, file: string): T[] {
  return readCsvWithLines(text, rowSchema, file).map((entry) => entry.data);
}
