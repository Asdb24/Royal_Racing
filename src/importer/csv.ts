import { parse } from 'csv-parse/sync';
import type { z } from 'zod';

interface ParsedRecordWithInfo {
  record: string[];
  info: {
    lines: number;
  };
}

export interface ParsedCsvRow<T> {
  line: number;
  data: T;
}

function countEmbeddedNewlines(record: readonly string[]): number {
  let total = 0;
  for (const field of record) {
    const matches = field.match(/\r\n|\n|\r/g);
    if (matches) {
      total += matches.length;
    }
  }
  return total;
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
  let parsed: ParsedRecordWithInfo[];
  try {
    parsed = parse(text, {
      bom: true,
      columns: false,
      skip_empty_lines: true,
      relax_column_count: true,
      info: true,
    }) as unknown as ParsedRecordWithInfo[];
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`${file}: lỗi cú pháp CSV (${message})`);
  }

  if (parsed.length === 0) {
    return [];
  }

  const headerEntry = parsed[0]!;
  const headers = headerEntry.record;
  const headerErrors: string[] = [];
  const seenHeaders = new Set<string>();

  for (let i = 0; i < headers.length; i++) {
    const h = headers[i]!;
    if (h.trim().length === 0) {
      headerErrors.push(`${file} dòng 1: tên cột thứ ${i + 1} đang trống`);
    } else if (seenHeaders.has(h)) {
      headerErrors.push(`${file} dòng 1: cột trùng lặp "${h}"`);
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
    const entry = parsed[i]!;
    const lineNo = entry.info.lines - countEmbeddedNewlines(entry.record);

    if (entry.record.length !== headers.length) {
      errors.push(
        `${file} dòng ${lineNo}: số cột không khớp (có ${entry.record.length}, cần ${headers.length})`,
      );
      continue;
    }

    const raw: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      raw[headers[c]!] = entry.record[c]!;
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
