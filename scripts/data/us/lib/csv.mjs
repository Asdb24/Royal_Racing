// Pure Node 26 CSV, slug, distance, and ISO-week helpers for US racing data.

export function parseCsv(text) {
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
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
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.length > 1 || row[0] !== '') rows.push(row);
  }
  if (rows.length === 0) return { headers: [], records: [] };
  const headers = rows[0];
  const records = rows.slice(1).map((r) => {
    const obj = {};
    for (let i = 0; i < headers.length; i++) {
      obj[headers[i]] = r[i] ?? '';
    }
    return obj;
  });
  return { headers, records };
}

function escapeField(val) {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function stringifyCsv(headers, records) {
  const lines = [headers.map(escapeField).join(',')];
  for (const rec of records) {
    lines.push(headers.map((h) => escapeField(rec[h] ?? '')).join(','));
  }
  return lines.join('\n') + '\n';
}

export function slugify(input) {
  return String(input)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’‘`"“”]/g, '')
    .replace(/&/g, ' and ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-+/g, '-');
}

export function normalizeName(input) {
  return String(input)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’‘`"“”.,:;!?()[\]]/g, '')
    .replace(/&/g, ' and ')
    .toLowerCase()
    .replace(/\b(stakes|stake|s|handicap|h|invitational|overnight|memorial|presented by.*|presented)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseFraction(str) {
  const s = str.trim();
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
  let normalized = s;
  for (const [glyph, val] of Object.entries(unicodeFracs)) {
    if (normalized.includes(glyph)) {
      normalized = normalized.replace(glyph, ` ${val} `);
    }
  }
  normalized = normalized.replace(/\s+/g, ' ').trim();
  // Match "1 1/16", "1-1/16", "11/16", "1 0.5", "6.5", "7"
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
  let s = String(raw)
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

  // Handle "1 mile 70 yards", "1m 70y", "1 mile and 70 yards", "1 mile 40 yds"
  let m = s.match(/^([\d\s./-½¼¾⅛⅜⅝⅞]+?)\s*(?:miles?|mi\.?|m)\s*(?:and\s*)?(\d+)\s*(?:yards?|yds?\.?|y)\b/);
  if (m) {
    const miles = parseFraction(m[1]);
    const yards = Number(m[2]);
    if (Number.isFinite(miles) && Number.isFinite(yards)) {
      return Math.round(miles * 8 * FURLONG_M + yards * YARD_M);
    }
  }

  // Handle "X furlongs Y yards"
  m = s.match(/^([\d\s./-½¼¾⅛⅜⅝⅞]+?)\s*(?:furlongs?|fur\.?|f)\s*(?:and\s*)?(\d+)\s*(?:yards?|yds?\.?|y)\b/);
  if (m) {
    const furlongs = parseFraction(m[1]);
    const yards = Number(m[2]);
    if (Number.isFinite(furlongs) && Number.isFinite(yards)) {
      return Math.round(furlongs * FURLONG_M + yards * YARD_M);
    }
  }

  // Handle miles: "1 1/16 miles", "1 mile", "1 1/4m"
  m = s.match(/^([\d\s./-½¼¾⅛⅜⅝⅞]+?)\s*(?:miles?|mi\.?|m)\b/);
  if (m) {
    const miles = parseFraction(m[1]);
    if (Number.isFinite(miles)) {
      return Math.round(miles * 8 * FURLONG_M);
    }
  }

  // Handle furlongs: "6 1/2 furlongs", "6f", "5.5 fur"
  m = s.match(/^([\d\s./-½¼¾⅛⅜⅝⅞]+?)\s*(?:furlongs?|fur\.?|f)\b/);
  if (m) {
    const furlongs = parseFraction(m[1]);
    if (Number.isFinite(furlongs)) {
      return Math.round(furlongs * FURLONG_M);
    }
  }

  return null;
}

// Compute ISO week (1..53), ISO week-year, and ISO weekday (1=Mon..7=Sun) for YYYY-MM-DD
export function getIsoWeek(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const isoDay = dt.getUTCDay() || 7;
  const thursday = new Date(dt.getTime());
  thursday.setUTCDate(dt.getUTCDate() + (4 - isoDay));
  const isoYear = thursday.getUTCFullYear();
  const jan1 = new Date(Date.UTC(isoYear, 0, 1));
  const week = Math.ceil((((thursday - jan1) / 86400000) + 1) / 7);
  return { isoYear, week, isoDay };
}

export function isoWeekToDate(isoYear, week, isoDay) {
  const jan4 = new Date(Date.UTC(isoYear, 0, 4));
  const jan4Day = jan4.getUTCDay() || 7;
  const mondayW1 = new Date(jan4.getTime());
  mondayW1.setUTCDate(jan4.getUTCDate() - (jan4Day - 1));
  const target = new Date(mondayW1.getTime());
  target.setUTCDate(mondayW1.getUTCDate() + (week - 1) * 7 + (isoDay - 1));
  const y = target.getUTCFullYear();
  const m = String(target.getUTCMonth() + 1).padStart(2, '0');
  const d = String(target.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// Map a 2026 date (YYYY-MM-DD) to the same ISO week and weekday in 2027.
// Note: 2026 has 53 ISO weeks, while 2027 has 52 ISO weeks (and 2027 W52 Sat/Sun are 2028-01-01/02).
// If the mapped date exceeds 2027-12-31, shift back 7 days (e.g. W51/W52) so it stays in 2027.
export function sameIsoWeekday2027(date2026) {
  const { week, isoDay } = getIsoWeek(date2026);
  const clampedWeek = Math.min(week, 52);
  let out = isoWeekToDate(2027, clampedWeek, isoDay);
  if (out > '2027-12-31') {
    out = isoWeekToDate(2027, clampedWeek - 1, isoDay);
  }
  if (out < '2027-01-01') {
    out = isoWeekToDate(2027, clampedWeek + 1, isoDay);
  }
  return out;
}

export async function rateLimitedFetch(url, domainLastHit, opts = {}) {
  const u = new URL(url);
  const host = u.host;
  const last = domainLastHit.get(host) ?? 0;
  const wait = 1100 - (Date.now() - last);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  domainLastHit.set(host, Date.now());
  const headers = {
    'User-Agent': 'RoyalRacingDataCollector/1.0 (historical-schedule-index)',
    ...opts.headers,
  };
  return fetch(url, { ...opts, headers, signal: opts.signal ?? AbortSignal.timeout(20000) });
}
