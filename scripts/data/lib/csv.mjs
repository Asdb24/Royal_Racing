// Shared RFC 4180 CSV, slug, and distance helpers for Royal Racing data scripts.

function tokenizeCsvRecords(text) {
  const records = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let fieldStartedQuoted = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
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
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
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
  return records;
}

function recordsToObjects(records) {
  if (records.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = records[0];
  const rows = [];
  for (let r = 1; r < records.length; r++) {
    const rec = records[r];
    if (rec.length === 1 && rec[0] === '' && r === records.length - 1) {
      continue;
    }
    if (rec.length !== headers.length) {
      throw new Error(`CSV row ${r + 1} has ${rec.length} columns, expected ${headers.length}`);
    }
    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = rec[c];
    }
    rows.push(obj);
  }

  return { headers, rows };
}

export function parseCsv(input, opts = {}) {
  const rejectBom = opts.rejectBom ?? false;
  const rejectCrlf = opts.rejectCrlf ?? false;

  if (rejectBom && input.startsWith('\uFEFF')) {
    throw new Error('CSV must not start with a UTF-8 BOM');
  }
  const text = input.startsWith('\uFEFF') ? input.slice(1) : input;

  if (rejectCrlf && text.includes('\r')) {
    throw new Error('CSV must use LF line endings only (found CR)');
  }

  return recordsToObjects(tokenizeCsvRecords(text));
}

function escapeCsvField(value) {
  const s = value === null || value === undefined ? '' : String(value);
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replaceAll('"', '""')}"`;
  }
  return s;
}

export function stringifyCsv(headers, rows) {
  const lines = [headers.map(escapeCsvField).join(',')];
  for (const row of rows) {
    const values = headers.map((h) => escapeCsvField(row[h] ?? ''));
    lines.push(values.join(','));
  }
  return `${lines.join('\n')}\n`;
}

export function toSlug(name) {
  return String(name)
    .normalize('NFKD')
    .replaceAll(/[\u0300-\u036f]/g, '')
    .replaceAll(/['’‘`"“”]/g, '')
    .replaceAll(/&/g, ' and ')
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '')
    .replaceAll(/-+/g, '-');
}

function parseFraction(str) {
  const unicodeFracs = {
    '½': 0.5,
    '¼': 0.25,
    '¾': 0.75,
    '⅛': 0.125,
    '⅜': 0.375,
    '⅝': 0.625,
    '⅞': 0.875,
    '⅓': 1 / 3,
    '⅔': 2 / 3,
  };
  let normalized = str.trim();
  for (const [glyph, val] of Object.entries(unicodeFracs)) {
    if (normalized.includes(glyph)) {
      normalized = normalized.replace(glyph, ` ${val} `);
    }
  }
  normalized = normalized.replace(/\s+/g, ' ').trim();
  let m = normalized.match(/^(\d+)\s*[-\s]\s*(\d+)\s*\/\s*(\d+)$/);
  if (m) return Number(m[1]) + Number(m[2]) / Number(m[3]);
  m = normalized.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (m) return Number(m[1]) / Number(m[2]);
  m = normalized.match(/^(\d+)\s+(0\.\d+)$/);
  if (m) return Number(m[1]) + Number(m[2]);
  m = normalized.match(/^(\d+(?:\.\d+)?)$/);
  if (m) return Number(m[1]);
  return NaN;
}

const FURLONG_M = 201.168;
const YARD_M = 0.9144;

export function distanceToMeters(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.round(raw);
  const s = String(raw)
    .toLowerCase()
    .replace(/\{\{[^}]*\}\}/g, ' ')
    .replace(/about|abt\.?|approx\.?|~|,/g, ' ')
    .replace(/–|—/g, '-')
    .replace(/\s+/g, ' ')
    .trim();

  if (!s) return null;
  if (/^\d{3,4}\s*m(?:eters?)?$/.test(s)) {
    return Math.round(parseFloat(s));
  }

  let m = s.match(/^([\d\s./-½¼¾⅛⅜⅝⅞]+?)\s*(?:miles?|mi\.?|m)\s*(?:and\s*)?(\d+)\s*(?:yards?|yds?\.?|y)\b/);
  if (m) {
    const miles = parseFraction(m[1]);
    const yards = Number(m[2]);
    if (Number.isFinite(miles) && Number.isFinite(yards)) {
      return Math.round(miles * 8 * FURLONG_M + yards * YARD_M);
    }
  }

  m = s.match(/^([\d\s./-½¼¾⅛⅜⅝⅞]+?)\s*(?:furlongs?|fur\.?|f)\s*(?:and\s*)?(\d+)\s*(?:yards?|yds?\.?|y)\b/);
  if (m) {
    const furlongs = parseFraction(m[1]);
    const yards = Number(m[2]);
    if (Number.isFinite(furlongs) && Number.isFinite(yards)) {
      return Math.round(furlongs * FURLONG_M + yards * YARD_M);
    }
  }

  m = s.match(/^([\d\s./-½¼¾⅛⅜⅝⅞]+?)\s*(?:miles?|mi\.?|m)\b/);
  if (m) {
    const miles = parseFraction(m[1]);
    if (Number.isFinite(miles)) {
      return Math.round(miles * 8 * FURLONG_M);
    }
  }

  m = s.match(/^([\d\s./-½¼¾⅛⅜⅝⅞]+?)\s*(?:furlongs?|fur\.?|f)\b/);
  if (m) {
    const furlongs = parseFraction(m[1]);
    if (Number.isFinite(furlongs)) {
      return Math.round(furlongs * FURLONG_M);
    }
  }

  return null;
}
