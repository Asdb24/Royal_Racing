import fs from 'node:fs';
import path from 'node:path';

const DAY_MS = 86_400_000;

export const BLOCKED_DOMAIN_RE =
  /(?:^|\/\/|\.)(?:toba\.org|bloodhorse\.com|equibase\.com|paulickreport\.com|twinspires\.com|ftboa\.com|brisnet\.com|theracingbiz\.com|nyra\.com|vertexaisearch\.cloud\.google\.com)(?:\/|$)/i;

const US_2026_HOLIDAY_TO_2027 = new Map<string, string>([
  ['2026-05-25', '2027-05-31'],
  ['2026-07-04', '2027-07-04'],
  ['2026-09-07', '2027-09-06'],
  ['2026-11-26', '2027-11-25'],
]);

const US_HOLIDAYS_2027 = new Map<string, string>([
  ['memorial_day', '2027-05-31'],
  ['independence_day', '2027-07-04'],
  ['labor_day', '2027-09-06'],
  ['thanksgiving', '2027-11-25'],
]);

function tokenizeCsv(text: string): string[][] {
  const records: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let startedQuoted = false;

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
      if (field.length !== 0 || startedQuoted) {
        throw new Error(`Unexpected quote at index ${i} in CSV`);
      }
      inQuotes = true;
      startedQuoted = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
      startedQuoted = false;
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      records.push(row);
      row = [];
      field = '';
      startedQuoted = false;
    } else {
      field += ch;
    }
  }
  if (inQuotes) throw new Error('Unterminated quoted field in CSV');
  if (field.length > 0 || row.length > 0 || startedQuoted) {
    row.push(field);
    records.push(row);
  }
  return records;
}

export function readStrictCsv(filePath: string): { headers: string[]; rows: Record<string, string>[] } {
  const bytes = fs.readFileSync(filePath);
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  if (text.startsWith('\uFEFF')) throw new Error(`${filePath}: UTF-8 BOM forbidden`);
  if (text.includes('\r')) throw new Error(`${filePath}: CRLF/CR forbidden, use LF only`);
  if (!text.endsWith('\n')) throw new Error(`${filePath}: must end with trailing LF`);

  const records = tokenizeCsv(text);
  if (records.length === 0) return { headers: [], rows: [] };
  const headers = records[0]!;
  const rows: Record<string, string>[] = [];

  for (let r = 1; r < records.length; r++) {
    const rec = records[r]!;
    if (rec.length === 1 && rec[0] === '' && r === records.length - 1) continue;
    if (rec.length !== headers.length) {
      throw new Error(`${filePath} row ${r + 1}: got ${rec.length} cols, expected ${headers.length}`);
    }
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]!] = rec[c]!;
    }
    rows.push(obj);
  }
  return { headers, rows };
}

function escapeField(value: string): string {
  if (value.includes(',') || value.includes('"') || value.includes('\n') || value.includes('\r')) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

export function writeStrictCsv<T extends object>(
  relPath: string,
  headers: readonly string[],
  rows: readonly T[],
): void {
  const lines = [headers.map(escapeField).join(',')];
  for (const row of rows) {
    const rec = row as Record<string, unknown>;
    lines.push(headers.map((h) => escapeField(String(rec[h] ?? ''))).join(','));
  }
  const fullPath = path.resolve(relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, `${lines.join('\n')}\n`, 'utf8');
}

export function toSlug(name: string): string {
  return name
    .normalize('NFKD')
    .replaceAll(/[\u0300-\u036f]/g, '')
    .replaceAll(/['’‘`"“”]/g, '')
    .replaceAll(/&/g, ' and ')
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '')
    .replaceAll(/-+/g, '-');
}

export function parseYmdUtc(dateStr: string): { year: number; ms: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) throw new Error(`Invalid date format (expected YYYY-MM-DD): ${dateStr}`);
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const ms = Date.UTC(year, month - 1, day);
  const dt = new Date(ms);
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() + 1 !== month || dt.getUTCDate() !== day) {
    throw new Error(`Non-existent calendar date: ${dateStr}`);
  }
  return { year, ms };
}

export function isReal2027Date(dateStr: string): boolean {
  if (!/^2027-\d{2}-\d{2}$/.test(dateStr)) return false;
  try {
    parseYmdUtc(dateStr);
    return true;
  } catch {
    return false;
  }
}

export function formatYmdUtc(ms: number): string {
  const dt = new Date(ms);
  const y = String(dt.getUTCFullYear()).padStart(4, '0');
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function projectTentative2027(
  baseDate: string,
  country: 'JP' | 'US',
  holiday?: 'memorial_day' | 'independence_day' | 'labor_day' | 'thanksgiving' | false,
  holidayOffset = 0,
): string {
  const { year, ms } = parseYmdUtc(baseDate);
  if (year >= 2027) throw new Error(`base_date_2026 must be before 2027: ${baseDate}`);

  let out: string;
  if (country === 'US' && typeof holiday === 'string') {
    const baseHoliday = US_HOLIDAYS_2027.get(holiday);
    if (!baseHoliday) throw new Error(`Unknown holiday key: ${holiday}`);
    out = formatYmdUtc(parseYmdUtc(baseHoliday).ms + holidayOffset * DAY_MS);
  } else if (country === 'US' && holiday !== false && US_2026_HOLIDAY_TO_2027.has(baseDate)) {
    out = US_2026_HOLIDAY_TO_2027.get(baseDate)!;
  } else {
    out = formatYmdUtc(ms + (2027 - year) * 364 * DAY_MS);
  }

  if (country === 'US' && out === '2027-12-25') out = '2027-12-26';
  return out;
}

export function isHomepageUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    return (u.pathname === '' || u.pathname === '/') && u.search === '';
  } catch {
    return false;
  }
}

export function isValidSourceUrl(rawUrl: string): string | null {
  if (!/^https:\/\/[^\s]+$/.test(rawUrl)) return `source_url must be https:// without spaces: ${rawUrl}`;
  try {
    new URL(rawUrl);
  } catch {
    return `unparseable source_url: ${rawUrl}`;
  }
  if (BLOCKED_DOMAIN_RE.test(rawUrl)) return `blocked or redirect domain forbidden: ${rawUrl}`;
  if (isHomepageUrl(rawUrl)) return `bare homepage URL forbidden: ${rawUrl}`;
  return null;
}
