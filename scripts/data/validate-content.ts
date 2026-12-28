import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(process.cwd(), 'data');

const ALLOWED_VENUES = [
  'sapporo',
  'hakodate',
  'fukushima',
  'niigata',
  'tokyo',
  'nakayama',
  'chukyo',
  'kyoto',
  'hanshin',
  'kokura',
  'monbetsu',
  'morioka',
  'mizusawa',
  'urawa',
  'funabashi',
  'oi',
  'kawasaki',
  'kanazawa',
  'kasamatsu',
  'nagoya',
  'sonoda',
  'himeji',
  'kochi',
  'saga',
  'obihiro',
  'churchill-downs',
  'belmont-park',
] as const;

const MAJOR_VENUES = [
  'sapporo',
  'hakodate',
  'fukushima',
  'niigata',
  'tokyo',
  'nakayama',
  'chukyo',
  'kyoto',
  'hanshin',
  'kokura',
  'churchill-downs',
  'belmont-park',
] as const;

const EXPECTED_HEADERS: Record<string, string[]> = {
  'horses.csv': [
    'slug',
    'name',
    'name_ja',
    'country',
    'foaled_year',
    'sex',
    'starts',
    'wins',
    'active',
    'legend',
    'silk_pattern',
    'silk_color_a',
    'silk_color_b',
    'source_url',
  ],
  'horse-titles.csv': ['horse_slug', 'title_en', 'year'],
  'jockeys.csv': ['slug', 'name', 'name_ja', 'country', 'note_vi', 'note_en', 'source_url'],
  'horse-jockeys.csv': ['horse_slug', 'jockey_slug'],
  'venue-events.csv': [
    'venue_slug',
    'year',
    'on_date',
    'kind',
    'title_vi',
    'title_en',
    'body_vi',
    'body_en',
    'featured',
    'horse_slugs',
    'source_url',
  ],
};

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const URL_RE = /^https?:\/\/[^\s]+$/;
const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;
const YEAR_RE = /^\d{4}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const INT_RE = /^\d+$/;

const COUNTRIES = new Set(['US', 'JP']);
const SEXES = new Set(['horse', 'mare', 'gelding']);
const SILK_PATTERNS = new Set(['chevron', 'hoop', 'diamond', 'spot']);
const EVENT_KINDS = new Set(['founding', 'record', 'victory', 'shock', 'building']);
const ALLOWED_VENUE_SET = new Set<string>(ALLOWED_VENUES);

interface ParsedRow {
  line: number;
  fields: Record<string, string>;
}

interface ParsedCsv {
  file: string;
  headers: string[];
  rows: ParsedRow[];
}

const errors: string[] = [];

function addError(file: string, line: number | null, message: string): void {
  const prefix = line !== null ? `${file}:${line}` : file;
  errors.push(`${prefix}: ${message}`);
}

function parseRfc4180(file: string, rawBytes: Buffer): ParsedCsv | null {
  if (rawBytes.length >= 3 && rawBytes[0] === 0xef && rawBytes[1] === 0xbb && rawBytes[2] === 0xbf) {
    addError(file, 1, 'File contains UTF-8 BOM (must be UTF-8 without BOM).');
  }

  const text = rawBytes.toString('utf8');
  if (text.includes('\r')) {
    addError(file, null, 'File contains CR/CRLF line endings (must use LF only).');
  }

  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const records: Array<{ startLine: number; values: string[] }> = [];

  let field = '';
  let row: string[] = [];
  let inQuotes = false;
  let line = 1;
  let recordStartLine = 1;
  let fieldJustClosed = false;

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i]!;

    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
          fieldJustClosed = true;
        }
      } else {
        if (ch === '\n') line++;
        field += ch;
      }
      continue;
    }

    if (fieldJustClosed && ch !== ',' && ch !== '\n') {
      addError(file, line, `Unexpected character "${ch}" after closing quote.`);
      fieldJustClosed = false;
    }

    if (ch === '"') {
      if (field.length > 0) {
        addError(file, line, 'Unexpected quote inside unquoted field.');
      }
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
    addError(file, recordStartLine, 'Unterminated quoted field at end of file.');
    return null;
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    records.push({ startLine: recordStartLine, values: row });
  }

  if (records.length === 0) {
    addError(file, 1, 'CSV file is empty.');
    return null;
  }

  const headers = records[0]!.values;
  const expected = EXPECTED_HEADERS[file]!;
  if (headers.length !== expected.length || headers.some((h, idx) => h !== expected[idx])) {
    addError(file, 1, `Header mismatch. Expected "${expected.join(',')}", got "${headers.join(',')}".`);
    return null;
  }

  const rows: ParsedRow[] = [];
  for (let i = 1; i < records.length; i++) {
    const rec = records[i]!;
    if (rec.values.length === 1 && rec.values[0] === '') {
      addError(file, rec.startLine, 'Empty blank line in CSV.');
      continue;
    }
    if (rec.values.length !== headers.length) {
      addError(file, rec.startLine, `Expected ${headers.length} columns, got ${rec.values.length}.`);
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

function loadCsv(file: string): ParsedCsv | null {
  const fullPath = path.join(DATA_DIR, file);
  if (!fs.existsSync(fullPath)) {
    addError(file, null, `Missing file: ${fullPath}`);
    return null;
  }
  const raw = fs.readFileSync(fullPath);
  return parseRfc4180(file, raw);
}

function isBool(value: string): boolean {
  return value === 'true' || value === 'false';
}

function isValidDate(value: string): { year: number; valid: boolean } {
  const m = DATE_RE.exec(value);
  if (!m) return { year: NaN, valid: false };
  const year = Number.parseInt(m[1]!, 10);
  const month = Number.parseInt(m[2]!, 10);
  const day = Number.parseInt(m[3]!, 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return { year, valid: false };
  const dt = new Date(Date.UTC(year, month - 1, day));
  const ok =
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day;
  return { year, valid: ok };
}

function countSentencesStrict(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const parts = trimmed.split(/[.!?]+(?:\s+|$)/).filter((p) => p.trim().length > 0);
  return parts.length;
}

function countSentencesSmart(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const protectedText = trimmed.replace(
    /\b(?:Mr|Mrs|Ms|Dr|St|Jr|Sr|vs|No|U\.S|Inc|Ltd|Corp)\./g,
    (m) => m.replaceAll('.', '\u2024'),
  );
  const parts = protectedText.split(/[.!?]+(?:\s+|$)/).filter((p) => p.trim().length > 0);
  return parts.length;
}

function main(): void {
  const horsesCsv = loadCsv('horses.csv');
  const titlesCsv = loadCsv('horse-titles.csv');
  const jockeysCsv = loadCsv('jockeys.csv');
  const horseJockeysCsv = loadCsv('horse-jockeys.csv');
  const eventsCsv = loadCsv('venue-events.csv');

  const horseSlugs = new Set<string>();
  const horseCountByCountry: Record<string, number> = { US: 0, JP: 0 };

  if (horsesCsv) {
    for (const { line, fields } of horsesCsv.rows) {
      const slug = fields['slug']!;
      if (!SLUG_RE.test(slug)) {
        addError('horses.csv', line, `Invalid slug "${slug}".`);
      } else if (horseSlugs.has(slug)) {
        addError('horses.csv', line, `Duplicate horse slug "${slug}".`);
      } else {
        horseSlugs.add(slug);
      }

      if (!fields['name']!.trim()) addError('horses.csv', line, 'name is required.');

      const country = fields['country']!;
      if (!COUNTRIES.has(country)) {
        addError('horses.csv', line, `Invalid country "${country}" (expected US|JP).`);
      } else {
        horseCountByCountry[country] = (horseCountByCountry[country] ?? 0) + 1;
      }

      const foaled = fields['foaled_year']!;
      if (!YEAR_RE.test(foaled)) {
        addError('horses.csv', line, `Invalid foaled_year "${foaled}".`);
      } else {
        const y = Number.parseInt(foaled, 10);
        if (y < 1850 || y > 2026) addError('horses.csv', line, `Out-of-range foaled_year "${foaled}".`);
      }

      if (!SEXES.has(fields['sex']!)) {
        addError('horses.csv', line, `Invalid sex "${fields['sex']}" (expected horse|mare|gelding).`);
      }

      const startsStr = fields['starts']!;
      const winsStr = fields['wins']!;
      if (!INT_RE.test(startsStr) || !INT_RE.test(winsStr)) {
        addError('horses.csv', line, `starts ("${startsStr}") and wins ("${winsStr}") must be non-negative integers.`);
      } else {
        const starts = Number.parseInt(startsStr, 10);
        const wins = Number.parseInt(winsStr, 10);
        if (wins > starts) {
          addError('horses.csv', line, `wins (${wins}) exceeds starts (${starts}).`);
        }
      }

      if (!isBool(fields['active']!)) addError('horses.csv', line, `Invalid active boolean "${fields['active']}".`);
      if (!isBool(fields['legend']!)) addError('horses.csv', line, `Invalid legend boolean "${fields['legend']}".`);

      if (!SILK_PATTERNS.has(fields['silk_pattern']!)) {
        addError('horses.csv', line, `Invalid silk_pattern "${fields['silk_pattern']}".`);
      }
      const colorA = fields['silk_color_a']!;
      const colorB = fields['silk_color_b']!;
      if (!HEX_COLOR_RE.test(colorA)) addError('horses.csv', line, `Invalid silk_color_a "${colorA}".`);
      if (!HEX_COLOR_RE.test(colorB)) addError('horses.csv', line, `Invalid silk_color_b "${colorB}".`);
      if (colorA.toLowerCase() === colorB.toLowerCase()) {
        addError('horses.csv', line, `silk_color_a and silk_color_b must differ ("${colorA}").`);
      }

      if (!URL_RE.test(fields['source_url']!)) {
        addError('horses.csv', line, `Invalid source_url "${fields['source_url']}".`);
      }
    }

    if ((horseCountByCountry['US'] ?? 0) < 12) {
      addError('horses.csv', null, `Need at least 12 US horses, found ${horseCountByCountry['US']}.`);
    }
    if ((horseCountByCountry['JP'] ?? 0) < 12) {
      addError('horses.csv', null, `Need at least 12 JP horses, found ${horseCountByCountry['JP']}.`);
    }
  }

  const titleKeys = new Set<string>();
  if (titlesCsv) {
    for (const { line, fields } of titlesCsv.rows) {
      const horseSlug = fields['horse_slug']!;
      const titleEn = fields['title_en']!;
      const year = fields['year']!;
      if (!horseSlugs.has(horseSlug)) {
        addError('horse-titles.csv', line, `Unknown horse_slug "${horseSlug}".`);
      }
      if (!titleEn.trim()) {
        addError('horse-titles.csv', line, 'title_en is required.');
      }
      if (!YEAR_RE.test(year)) {
        addError('horse-titles.csv', line, `Invalid year "${year}".`);
      }
      const key = `${horseSlug}\0${titleEn}\0${year}`;
      if (titleKeys.has(key)) {
        addError('horse-titles.csv', line, `Duplicate (horse_slug, title_en, year): (${horseSlug}, ${titleEn}, ${year}).`);
      } else {
        titleKeys.add(key);
      }
    }
  }

  const jockeySlugs = new Set<string>();
  const jockeyCountByCountry: Record<string, number> = { US: 0, JP: 0 };

  if (jockeysCsv) {
    for (const { line, fields } of jockeysCsv.rows) {
      const slug = fields['slug']!;
      if (!SLUG_RE.test(slug)) {
        addError('jockeys.csv', line, `Invalid slug "${slug}".`);
      } else if (jockeySlugs.has(slug)) {
        addError('jockeys.csv', line, `Duplicate jockey slug "${slug}".`);
      } else {
        jockeySlugs.add(slug);
      }

      if (!fields['name']!.trim()) addError('jockeys.csv', line, 'name is required.');

      const country = fields['country']!;
      if (!COUNTRIES.has(country)) {
        addError('jockeys.csv', line, `Invalid country "${country}" (expected US|JP).`);
      } else {
        jockeyCountByCountry[country] = (jockeyCountByCountry[country] ?? 0) + 1;
      }

      if (!fields['note_vi']!.trim()) addError('jockeys.csv', line, 'note_vi is required.');
      if (!fields['note_en']!.trim()) addError('jockeys.csv', line, 'note_en is required.');
      if (!URL_RE.test(fields['source_url']!)) {
        addError('jockeys.csv', line, `Invalid source_url "${fields['source_url']}".`);
      }
    }

    if ((jockeyCountByCountry['US'] ?? 0) < 8) {
      addError('jockeys.csv', null, `Need at least 8 US jockeys, found ${jockeyCountByCountry['US']}.`);
    }
    if ((jockeyCountByCountry['JP'] ?? 0) < 8) {
      addError('jockeys.csv', null, `Need at least 8 JP jockeys, found ${jockeyCountByCountry['JP']}.`);
    }
  }

  const hjKeys = new Set<string>();
  if (horseJockeysCsv) {
    for (const { line, fields } of horseJockeysCsv.rows) {
      const h = fields['horse_slug']!;
      const j = fields['jockey_slug']!;
      if (!horseSlugs.has(h)) addError('horse-jockeys.csv', line, `Unknown horse_slug "${h}".`);
      if (!jockeySlugs.has(j)) addError('horse-jockeys.csv', line, `Unknown jockey_slug "${j}".`);
      const key = `${h}\0${j}`;
      if (hjKeys.has(key)) {
        addError('horse-jockeys.csv', line, `Duplicate pair (${h}, ${j}).`);
      } else {
        hjKeys.add(key);
      }
    }
  }

  const eventCountByVenue: Record<string, number> = {};
  const foundingCountByVenue: Record<string, number> = {};
  for (const v of ALLOWED_VENUES) {
    eventCountByVenue[v] = 0;
    foundingCountByVenue[v] = 0;
  }
  const eventKeys = new Set<string>();

  if (eventsCsv) {
    for (const { line, fields } of eventsCsv.rows) {
      const venue = fields['venue_slug']!;
      if (!ALLOWED_VENUE_SET.has(venue)) {
        addError('venue-events.csv', line, `Unknown venue_slug "${venue}".`);
      } else {
        eventCountByVenue[venue] = (eventCountByVenue[venue] ?? 0) + 1;
      }

      const yearStr = fields['year']!;
      let yearNum = NaN;
      if (!YEAR_RE.test(yearStr)) {
        addError('venue-events.csv', line, `Invalid year "${yearStr}".`);
      } else {
        yearNum = Number.parseInt(yearStr, 10);
        if (yearNum < 1800 || yearNum > 2030) {
          addError('venue-events.csv', line, `Out-of-range year "${yearStr}".`);
        }
      }

      const onDate = fields['on_date']!;
      if (onDate !== '') {
        const check = isValidDate(onDate);
        if (!check.valid) {
          addError('venue-events.csv', line, `Invalid calendar date on_date "${onDate}".`);
        } else if (Number.isFinite(yearNum) && check.year !== yearNum) {
          addError('venue-events.csv', line, `on_date year (${check.year}) does not match year (${yearNum}).`);
        }
      }

      const kind = fields['kind']!;
      if (!EVENT_KINDS.has(kind)) {
        addError('venue-events.csv', line, `Invalid kind "${kind}".`);
      } else if (kind === 'founding' && ALLOWED_VENUE_SET.has(venue)) {
        foundingCountByVenue[venue] = (foundingCountByVenue[venue] ?? 0) + 1;
      }

      const titleVi = fields['title_vi']!;
      const titleEn = fields['title_en']!;
      if (!titleVi.trim()) addError('venue-events.csv', line, 'title_vi is required.');
      if (!titleEn.trim()) addError('venue-events.csv', line, 'title_en is required.');

      const key = `${venue}\0${yearStr}\0${titleEn}`;
      if (eventKeys.has(key)) {
        addError('venue-events.csv', line, `Duplicate (venue_slug, year, title_en): (${venue}, ${yearStr}, ${titleEn}).`);
      } else {
        eventKeys.add(key);
      }

      const bodyVi = fields['body_vi']!;
      const bodyEn = fields['body_en']!;
      const viStrict = countSentencesStrict(bodyVi);
      const viSmart = countSentencesSmart(bodyVi);
      const enStrict = countSentencesStrict(bodyEn);
      const enSmart = countSentencesSmart(bodyEn);

      if (viSmart < 2 || viSmart > 4) {
        addError('venue-events.csv', line, `body_vi has ${viSmart} sentences (must be 2-4).`);
      } else if (viStrict !== viSmart) {
        addError('venue-events.csv', line, `body_vi has ambiguous period abbreviations (strict=${viStrict}, smart=${viSmart}).`);
      }
      if (enSmart < 2 || enSmart > 4) {
        addError('venue-events.csv', line, `body_en has ${enSmart} sentences (must be 2-4).`);
      } else if (enStrict !== enSmart) {
        addError('venue-events.csv', line, `body_en has ambiguous period abbreviations (strict=${enStrict}, smart=${enSmart}).`);
      }

      if (!isBool(fields['featured']!)) {
        addError('venue-events.csv', line, `Invalid featured boolean "${fields['featured']}".`);
      }

      const hs = fields['horse_slugs']!;
      if (hs !== '') {
        const parts = hs.split(';');
        const seen = new Set<string>();
        for (const slug of parts) {
          if (!slug || !SLUG_RE.test(slug)) {
            addError('venue-events.csv', line, `Invalid horse_slug "${slug}" in horse_slugs.`);
          } else if (!horseSlugs.has(slug)) {
            addError('venue-events.csv', line, `Unknown horse_slug "${slug}" in horse_slugs.`);
          } else if (seen.has(slug)) {
            addError('venue-events.csv', line, `Duplicate horse_slug "${slug}" in horse_slugs.`);
          }
          seen.add(slug);
        }
      }

      if (!URL_RE.test(fields['source_url']!)) {
        addError('venue-events.csv', line, `Invalid source_url "${fields['source_url']}".`);
      }
    }

    for (const v of MAJOR_VENUES) {
      if ((eventCountByVenue[v] ?? 0) < 8) {
        addError('venue-events.csv', null, `Major venue "${v}" needs >= 8 events, found ${eventCountByVenue[v]}.`);
      }
    }

    for (const v of ALLOWED_VENUES) {
      if ((foundingCountByVenue[v] ?? 0) < 1) {
        addError('venue-events.csv', null, `Venue "${v}" is missing a founding event.`);
      }
    }

    if ((eventCountByVenue['himeji'] ?? 0) >= 8) {
      addError('venue-events.csv', null, `Venue "himeji" must have < 8 events (found ${eventCountByVenue['himeji']}) per phase-1 e2e requirement.`);
    }
  }

  console.log('=== Content Validation Summary ===');
  console.log(`horses.csv:        ${horsesCsv?.rows.length ?? 0} rows (US=${horseCountByCountry['US']}, JP=${horseCountByCountry['JP']})`);
  console.log(`horse-titles.csv:  ${titlesCsv?.rows.length ?? 0} rows`);
  console.log(`jockeys.csv:       ${jockeysCsv?.rows.length ?? 0} rows (US=${jockeyCountByCountry['US']}, JP=${jockeyCountByCountry['JP']})`);
  console.log(`horse-jockeys.csv: ${horseJockeysCsv?.rows.length ?? 0} rows`);
  console.log(`venue-events.csv:  ${eventsCsv?.rows.length ?? 0} rows`);
  console.log('\nEvents per venue (founding count):');
  for (const v of ALLOWED_VENUES) {
    const count = eventCountByVenue[v] ?? 0;
    const founding = foundingCountByVenue[v] ?? 0;
    console.log(`  ${v.padEnd(16)} ${String(count).padStart(2)} (founding: ${founding})`);
  }

  if (errors.length > 0) {
    console.error(`\nFAILED with ${errors.length} error(s):`);
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }

  console.log('\nOK: All content CSV checks passed.');
}

main();
