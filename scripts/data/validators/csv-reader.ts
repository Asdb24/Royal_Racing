import fs from 'node:fs';
import path from 'node:path';

export interface ParsedRow {
  line: number;
  fields: Record<string, string>;
}

export interface ParsedCsv {
  file: string;
  headers: string[];
  rows: ParsedRow[];
}

export interface ValidationContext {
  errors: string[];
}

interface RawRecord {
  startLine: number;
  values: string[];
}

export function createContext(): ValidationContext {
  return { errors: [] };
}

export function addError(
  ctx: ValidationContext,
  file: string,
  line: number | null,
  message: string,
): void {
  const prefix = line !== null ? `${file}:${line}` : file;
  ctx.errors.push(`${prefix}: ${message}`);
}

function tokenizeCsv(ctx: ValidationContext, file: string, text: string): RawRecord[] | null {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const records: RawRecord[] = [];
  let field = '';
  let row: string[] = [];
  let inQuotes = false;
  let line = 1;
  let recordStartLine = 1;
  let fieldJustClosed = false;

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i]!;
    if (inQuotes) {
      if (ch === '"' && normalized[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
        fieldJustClosed = true;
      } else {
        if (ch === '\n') line++;
        field += ch;
      }
      continue;
    }
    if (fieldJustClosed && ch !== ',' && ch !== '\n') {
      addError(ctx, file, line, `Unexpected character "${ch}" after closing quote.`);
      fieldJustClosed = false;
    }
    if (ch === '"') {
      if (field.length > 0) addError(ctx, file, line, 'Unexpected quote inside unquoted field.');
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
      fieldJustClosed = false;
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      fieldJustClosed = false;
      if (!(row.length === 1 && row[0] === '' && i === normalized.length - 1)) {
        records.push({ startLine: recordStartLine, values: row });
      }
      row = [];
      line++;
      recordStartLine = line;
    } else {
      field += ch;
    }
  }

  if (inQuotes) {
    addError(ctx, file, recordStartLine, 'Unterminated quoted field at end of file.');
    return null;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    records.push({ startLine: recordStartLine, values: row });
  }
  return records;
}

function buildParsedCsv(
  ctx: ValidationContext,
  file: string,
  records: RawRecord[],
  expectedHeaders?: string[],
): ParsedCsv | null {
  if (records.length === 0) {
    addError(ctx, file, 1, 'CSV file is empty.');
    return null;
  }
  const headers = records[0]!.values;
  if (expectedHeaders) {
    const headerMismatch =
      headers.length !== expectedHeaders.length ||
      headers.some((h, idx) => h !== expectedHeaders[idx]);
    if (headerMismatch) {
      addError(
        ctx,
        file,
        1,
        `Header mismatch. Expected "${expectedHeaders.join(',')}", got "${headers.join(',')}".`,
      );
      return null;
    }
  }

  const rows: ParsedRow[] = [];
  for (let i = 1; i < records.length; i++) {
    const rec = records[i]!;
    if (rec.values.length === 1 && rec.values[0] === '') {
      addError(ctx, file, rec.startLine, 'Empty blank line in CSV.');
      continue;
    }
    if (rec.values.length !== headers.length) {
      addError(ctx, file, rec.startLine, `Expected ${headers.length} columns, got ${rec.values.length}.`);
      continue;
    }
    const fields: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      fields[headers[c]!] = rec.values[c]!;
    }
    rows.push({ line: rec.startLine, fields });
  }
  return { file, headers, rows };
}

export function loadCsv(
  ctx: ValidationContext,
  dataDir: string,
  file: string,
  expectedHeaders?: string[],
): ParsedCsv | null {
  const fullPath = path.join(dataDir, file);
  if (!fs.existsSync(fullPath)) {
    addError(ctx, file, null, `Missing file: ${fullPath}`);
    return null;
  }
  const rawBytes = fs.readFileSync(fullPath);
  if (rawBytes.length >= 3 && rawBytes[0] === 0xef && rawBytes[1] === 0xbb && rawBytes[2] === 0xbf) {
    addError(ctx, file, 1, 'File contains UTF-8 BOM (must be UTF-8 without BOM).');
  }
  const text = rawBytes.toString('utf8');
  if (text.includes('\r')) {
    addError(ctx, file, null, 'File contains CR/CRLF line endings (must use LF only).');
  }
  const records = tokenizeCsv(ctx, file, text);
  if (!records) return null;
  return buildParsedCsv(ctx, file, records, expectedHeaders);
}
