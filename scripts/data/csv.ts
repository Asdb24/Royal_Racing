export type CsvRow = Record<string, string>;

export interface ParsedCsv {
  headers: string[];
  rows: CsvRow[];
}

export interface ParseCsvOptions {
  rejectBom?: boolean;
  rejectCrlf?: boolean;
}

/**
 * RFC 4180 CSV parser. Supports quoted fields, escaped quotes (""),
 * embedded commas, and embedded newlines inside quoted fields.
 */
export function parseCsv(input: string, opts: ParseCsvOptions = {}): ParsedCsv {
  if (opts.rejectBom && input.startsWith('\uFEFF')) {
    throw new Error('CSV must not start with a UTF-8 BOM');
  }
  const text = input.startsWith('\uFEFF') ? input.slice(1) : input;

  if (opts.rejectCrlf && text.includes('\r')) {
    throw new Error('CSV must use LF line endings only (found CR)');
  }

  const records: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let fieldStartedQuoted = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      if (field.length === 0 && !fieldStartedQuoted) {
        inQuotes = true;
        fieldStartedQuoted = true;
      } else {
        throw new Error(`Unexpected quote at index ${i} in unquoted field`);
      }
    } else if (ch === ',') {
      row.push(field);
      field = '';
      fieldStartedQuoted = false;
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') {
        i++;
      }
      row.push(field);
      records.push(row);
      row = [];
      field = '';
      fieldStartedQuoted = false;
    } else if (ch === '\n') {
      row.push(field);
      records.push(row);
      row = [];
      field = '';
      fieldStartedQuoted = false;
    } else {
      field += ch;
    }
  }

  if (inQuotes) {
    throw new Error('Unterminated quoted field in CSV');
  }

  if (field.length > 0 || row.length > 0 || fieldStartedQuoted) {
    row.push(field);
    records.push(row);
  }

  if (records.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = records[0]!;
  const rows: CsvRow[] = [];
  for (let r = 1; r < records.length; r++) {
    const rec = records[r]!;
    if (rec.length === 1 && rec[0] === '' && r === records.length - 1) {
      continue;
    }
    if (rec.length !== headers.length) {
      throw new Error(
        `CSV row ${r + 1} has ${rec.length} columns, expected ${headers.length}`,
      );
    }
    const obj: CsvRow = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]!] = rec[c]!;
    }
    rows.push(obj);
  }

  return { headers, rows };
}

function escapeCsvField(value: string): string {
  if (
    value.includes(',') ||
    value.includes('"') ||
    value.includes('\n') ||
    value.includes('\r')
  ) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

/**
 * RFC 4180 CSV serializer with LF line endings and trailing newline.
 */
export function stringifyCsv(
  headers: readonly string[],
  rows: readonly CsvRow[],
): string {
  const lines: string[] = [headers.map(escapeCsvField).join(',')];
  for (const row of rows) {
    const values = headers.map((h) => escapeCsvField(row[h] ?? ''));
    lines.push(values.join(','));
  }
  return `${lines.join('\n')}\n`;
}

function parseYmdUtc(onDate: string): { year: number; month: number; day: number; ms: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(onDate);
  if (!match) {
    throw new Error(`Invalid date format (expected YYYY-MM-DD): ${onDate}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    throw new Error(`Invalid calendar date: ${onDate}`);
  }
  return { year, month, day, ms };
}

function formatYmdUtc(ms: number): string {
  const d = new Date(ms);
  const y = String(d.getUTCFullYear()).padStart(4, '0');
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

const DAY_MS = 86_400_000;

function isoWeekInfo(ms: number): { isoYear: number; isoWeek: number; isoWeekday: number } {
  const d = new Date(ms);
  const isoWeekday = d.getUTCDay() === 0 ? 7 : d.getUTCDay(); // 1=Mon .. 7=Sun
  const thursdayMs = ms + (4 - isoWeekday) * DAY_MS;
  const thursday = new Date(thursdayMs);
  const isoYear = thursday.getUTCFullYear();
  const jan4Ms = Date.UTC(isoYear, 0, 4);
  const jan4Day = new Date(jan4Ms).getUTCDay() === 0 ? 7 : new Date(jan4Ms).getUTCDay();
  const week1MondayMs = jan4Ms - (jan4Day - 1) * DAY_MS;
  const isoWeek = Math.floor((ms - (isoWeekday - 1) * DAY_MS - week1MondayMs) / (7 * DAY_MS)) + 1;
  return { isoYear, isoWeek, isoWeekday };
}

function isoWeeksInYear(isoYear: number): number {
  const dec28Ms = Date.UTC(isoYear, 11, 28);
  return isoWeekInfo(dec28Ms).isoWeek;
}

/**
 * Returns the YYYY-MM-DD date in `toYear` that has the same ISO-8601 week
 * and ISO weekday as `onDate`. If `onDate` is in ISO week 53 and `toYear`
 * only has 52 ISO weeks, clamps to week 52.
 */
export function sameIsoWeekday(onDate: string, toYear: number): string {
  const { ms } = parseYmdUtc(onDate);
  const { isoWeek, isoWeekday } = isoWeekInfo(ms);
  const targetWeek = Math.min(isoWeek, isoWeeksInYear(toYear));
  const jan4Ms = Date.UTC(toYear, 0, 4);
  const jan4Day = new Date(jan4Ms).getUTCDay() === 0 ? 7 : new Date(jan4Ms).getUTCDay();
  const week1MondayMs = jan4Ms - (jan4Day - 1) * DAY_MS;
  const targetMs = week1MondayMs + (targetWeek - 1) * 7 * DAY_MS + (isoWeekday - 1) * DAY_MS;
  return formatYmdUtc(targetMs);
}

/**
 * Converts a name to an ASCII lowercase hyphenated slug, stripping macrons
 * and other diacritics.
 */
export function toSlug(name: string): string {
  return name
    .normalize('NFKD')
    .replaceAll(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '');
}
