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
    'record_as_of',
    'active',
    'legend',
    'silk_pattern',
    'silk_color_a',
    'silk_color_b',
    'source_url',
  ],
  'horse-titles.csv': ['horse_slug', 'title_en', 'title_ja', 'title_vi', 'year'],
  'jockeys.csv': ['slug', 'name', 'name_ja', 'country', 'note_en', 'note_ja', 'note_vi', 'source_url'],
  'horse-jockeys.csv': ['horse_slug', 'jockey_slug'],
  'venue-events.csv': [
    'venue_slug',
    'year',
    'on_date',
    'kind',
    'title_en',
    'title_ja',
    'title_vi',
    'summary_en',
    'summary_ja',
    'summary_vi',
    'body_en',
    'body_ja',
    'body_vi',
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

// Dash prohibition: em-dash, en-dash, horizontal bar, double hyphen
const FORBIDDEN_DASH_RE = /[\u2014\u2013\u2015]|--/;

// Glossary forbidden terms (using Unicode boundaries for Vietnamese diacritics)
const FORBIDDEN_EN: Array<{ label: string; re: RegExp }> = [
  { label: 'US Horse of the Year', re: /(?<![\p{L}\p{N}])U\.?S\.?\s+Horse\s+of\s+the\s+Year(?![\p{L}\p{N}])/iu },
  { label: 'enduring fixture', re: /(?<![\p{L}\p{N}])enduring\s+fixture(?![\p{L}\p{N}])/iu },
  { label: 'anchor racing culture', re: /(?<![\p{L}\p{N}])anchor\s+racing\s+culture(?![\p{L}\p{N}])/iu },
  { label: 'Ohi', re: /(?<![\p{L}\p{N}])Ohi(?![\p{L}\p{N}])/iu },
  { label: 'Mombetsu', re: /(?<![\p{L}\p{N}])Mombetsu(?![\p{L}\p{N}])/iu },
];

const FORBIDDEN_VI: Array<{ label: string; re: RegExp }> = [
  { label: 'kỵ sĩ', re: /(?<![\p{L}\p{N}])kỵ\s+sĩ(?![\p{L}\p{N}])/iu },
  { label: 'tay nài', re: /(?<![\p{L}\p{N}])tay\s+nài(?![\p{L}\p{N}])/iu },
  { label: 'nài thủ', re: /(?<![\p{L}\p{N}])nài\s+thủ(?![\p{L}\p{N}])/iu },
  { label: 'siêu ngựa', re: /(?<![\p{L}\p{N}])siêu\s+ngựa(?![\p{L}\p{N}])/iu },
  { label: 'lẫy lừng', re: /(?<![\p{L}\p{N}])lẫy\s+lừng(?![\p{L}\p{N}])/iu },
  { label: 'định mệnh', re: /(?<![\p{L}\p{N}])định\s+mệnh(?![\p{L}\p{N}])/iu },
  { label: 'Ohi', re: /(?<![\p{L}\p{N}])Ohi(?![\p{L}\p{N}])/iu },
  { label: 'Mombetsu', re: /(?<![\p{L}\p{N}])Mombetsu(?![\p{L}\p{N}])/iu },
  { label: 'Tam Vương ngựa cái', re: /(?<![\p{L}\p{N}])Tam\s+Vương\s+ngựa\s+cái(?![\p{L}\p{N}])/iu },
  { label: 'US Horse of the Year', re: /(?<![\p{L}\p{N}])U\.?S\.?\s+Horse\s+of\s+the\s+Year(?![\p{L}\p{N}])/iu },
];

const FORBIDDEN_VI_HORSE_PRONOUNS: Array<{ label: string; re: RegExp }> = [
  { label: 'cậu', re: /(?<![\p{L}\p{N}])cậu(?![\p{L}\p{N}])/iu },
  { label: 'cô (standalone, not "cô ngựa")', re: /(?<![\p{L}\p{N}])cô(?!\s+ngựa)(?![\p{L}\p{N}])/iu },
  { label: 'anh (lowercase)', re: /(?<![\p{L}\p{N}])anh(?![\p{L}\p{N}])/u },
];

const FORBIDDEN_JA: Array<{ label: string; re: RegExp }> = [
  { label: 'Ohi', re: /(?<![\p{L}\p{N}])Ohi(?![\p{L}\p{N}])/iu },
  { label: 'Mombetsu', re: /(?<![\p{L}\p{N}])Mombetsu(?![\p{L}\p{N}])/iu },
];

const JA_POLITE_END_RE = /(?:です|ます|ました|でした|ません|ませんでした|ましょう|でしょうか)$/;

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

function splitSentencesStrict(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  return trimmed.split(/[.!?]+(?:\s+|$)/).map((p) => p.trim()).filter((p) => p.length > 0);
}

function splitSentencesSmart(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const protectedText = trimmed.replace(
    /\b(?:Mr|Mrs|Ms|Dr|St|Jr|Sr|vs|No|U\.S|Inc|Ltd|Corp)\./g,
    (m) => m.replaceAll('.', '\u2024'),
  );
  return protectedText
    .split(/[.!?]+(?:\s+|$)/)
    .map((p) => p.trim().replaceAll('\u2024', '.'))
    .filter((p) => p.length > 0);
}

function splitJaSentences(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  return trimmed.split('。').map((s) => s.trim()).filter((s) => s.length > 0);
}

function countWords(sentence: string): number {
  return sentence.trim().split(/\s+/).filter(Boolean).length;
}

function checkTextRules(
  file: string,
  line: number,
  col: string,
  text: string,
  lang: 'en' | 'ja' | 'vi',
  checkHorsePronouns = false,
): void {
  if (FORBIDDEN_DASH_RE.test(text)) {
    addError(file, line, `${col} contains forbidden dash (em-dash/en-dash/--).`);
  }
  const rules = lang === 'en' ? FORBIDDEN_EN : lang === 'vi' ? FORBIDDEN_VI : FORBIDDEN_JA;
  for (const r of rules) {
    if (r.re.test(text)) {
      addError(file, line, `${col} contains forbidden term "${r.label}".`);
    }
  }
  if (lang === 'vi' && checkHorsePronouns) {
    for (const r of FORBIDDEN_VI_HORSE_PRONOUNS) {
      if (r.re.test(text)) {
        addError(file, line, `${col} contains forbidden horse pronoun "${r.label}".`);
      }
    }
  }
}

function checkLatinProse(
  file: string,
  line: number,
  col: string,
  text: string,
  minSentences: number,
  maxSentences: number,
  maxWordsPerSentence: number,
): void {
  const strict = splitSentencesStrict(text);
  const smart = splitSentencesSmart(text);
  if (smart.length < minSentences || smart.length > maxSentences) {
    addError(file, line, `${col} has ${smart.length} sentence(s) (must be ${minSentences}-${maxSentences}).`);
  } else if (strict.length !== smart.length) {
    addError(file, line, `${col} has ambiguous period abbreviations (strict=${strict.length}, smart=${smart.length}).`);
  }
  for (let i = 0; i < smart.length; i++) {
    const wc = countWords(smart[i]!);
    if (wc >= maxWordsPerSentence) {
      addError(
        file,
        line,
        `${col} sentence ${i + 1} has ${wc} words (must be < ${maxWordsPerSentence}): "${smart[i]!.slice(0, 60)}..."`,
      );
    }
  }
}

function checkJaProse(
  file: string,
  line: number,
  col: string,
  text: string,
  minSentences: number,
  maxSentences: number,
  maxTotalChars?: number,
): void {
  const trimmed = text.trim();
  if (!trimmed.endsWith('。')) {
    addError(file, line, `${col} must end with "。".`);
  }
  const sents = splitJaSentences(trimmed);
  if (sents.length < minSentences || sents.length > maxSentences) {
    addError(file, line, `${col} has ${sents.length} sentence(s) (must be ${minSentences}-${maxSentences}).`);
  }
  for (let i = 0; i < sents.length; i++) {
    if (!JA_POLITE_END_RE.test(sents[i]!)) {
      addError(file, line, `${col} sentence ${i + 1} must end in polite です・ます form: "${sents[i]!}"`);
    }
  }
  if (maxTotalChars !== undefined && trimmed.length > maxTotalChars) {
    addError(file, line, `${col} length ${trimmed.length} chars exceeds max ${maxTotalChars}.`);
  }
}

function main(): void {
  const horsesCsv = loadCsv('horses.csv');
  const titlesCsv = loadCsv('horse-titles.csv');
  const jockeysCsv = loadCsv('jockeys.csv');
  const horseJockeysCsv = loadCsv('horse-jockeys.csv');
  const eventsCsv = loadCsv('venue-events.csv');

  const horseSlugs = new Set<string>();
  const horseCountByCountry: Record<string, number> = { US: 0, JP: 0 };
  const activeCountByCountry: Record<string, number> = { US: 0, JP: 0 };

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

      if (country === 'JP' && !fields['name_ja']!.trim()) {
        addError('horses.csv', line, 'name_ja is required for JP horses.');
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

      const active = fields['active']!;
      const recordAsOf = fields['record_as_of']!;
      if (!isBool(active)) {
        addError('horses.csv', line, `Invalid active boolean "${active}".`);
      } else if (active === 'true') {
        if (COUNTRIES.has(country)) {
          activeCountByCountry[country] = (activeCountByCountry[country] ?? 0) + 1;
        }
        const check = isValidDate(recordAsOf);
        if (!check.valid) {
          addError('horses.csv', line, `record_as_of "${recordAsOf}" must be valid YYYY-MM-DD when active=true.`);
        } else if (recordAsOf < '2026-07-01' || recordAsOf > '2026-12-31') {
          addError('horses.csv', line, `record_as_of "${recordAsOf}" must be in 2026-07-01..2026-12-31 for active horses.`);
        }
      } else if (recordAsOf !== '') {
        addError('horses.csv', line, `record_as_of must be empty when active=false (got "${recordAsOf}").`);
      }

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
    if ((activeCountByCountry['US'] ?? 0) < 8) {
      addError('horses.csv', null, `Need at least 8 active US horses, found ${activeCountByCountry['US']}.`);
    }
    if ((activeCountByCountry['JP'] ?? 0) < 8) {
      addError('horses.csv', null, `Need at least 8 active JP horses, found ${activeCountByCountry['JP']}.`);
    }
  }

  const titleKeys = new Set<string>();
  if (titlesCsv) {
    for (const { line, fields } of titlesCsv.rows) {
      const horseSlug = fields['horse_slug']!;
      const titleEn = fields['title_en']!;
      const titleJa = fields['title_ja']!;
      const titleVi = fields['title_vi']!;
      const year = fields['year']!;
      if (!horseSlugs.has(horseSlug)) {
        addError('horse-titles.csv', line, `Unknown horse_slug "${horseSlug}".`);
      }
      if (!titleEn.trim()) addError('horse-titles.csv', line, 'title_en is required.');
      if (!titleJa.trim()) addError('horse-titles.csv', line, 'title_ja is required.');
      if (!titleVi.trim()) addError('horse-titles.csv', line, 'title_vi is required.');
      checkTextRules('horse-titles.csv', line, 'title_en', titleEn, 'en');
      checkTextRules('horse-titles.csv', line, 'title_ja', titleJa, 'ja');
      checkTextRules('horse-titles.csv', line, 'title_vi', titleVi, 'vi');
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

      const noteEn = fields['note_en']!;
      const noteJa = fields['note_ja']!;
      const noteVi = fields['note_vi']!;
      if (!noteEn.trim()) addError('jockeys.csv', line, 'note_en is required.');
      if (!noteJa.trim()) addError('jockeys.csv', line, 'note_ja is required.');
      if (!noteVi.trim()) addError('jockeys.csv', line, 'note_vi is required.');

      if (noteEn.trim()) {
        checkTextRules('jockeys.csv', line, 'note_en', noteEn, 'en');
        checkLatinProse('jockeys.csv', line, 'note_en', noteEn, 2, 4, 25);
      }
      if (noteJa.trim()) {
        checkTextRules('jockeys.csv', line, 'note_ja', noteJa, 'ja');
        checkJaProse('jockeys.csv', line, 'note_ja', noteJa, 2, 4);
      }
      if (noteVi.trim()) {
        checkTextRules('jockeys.csv', line, 'note_vi', noteVi, 'vi');
        checkLatinProse('jockeys.csv', line, 'note_vi', noteVi, 2, 4, 25);
      }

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
  const horsesWithJockey = new Set<string>();
  const jockeysWithHorse = new Set<string>();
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
        horsesWithJockey.add(h);
        jockeysWithHorse.add(j);
      }
    }
  }

  for (const h of horseSlugs) {
    if (!horsesWithJockey.has(h)) {
      addError('horse-jockeys.csv', null, `Horse "${h}" has no linked jockey.`);
    }
  }
  for (const j of jockeySlugs) {
    if (!jockeysWithHorse.has(j)) {
      addError('horse-jockeys.csv', null, `Jockey "${j}" has no linked horse.`);
    }
  }
  if (!jockeysWithHorse.has('irad-ortiz-jr')) {
    addError('horse-jockeys.csv', null, 'Jockey "irad-ortiz-jr" must have at least one linked horse.');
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

      const titleEn = fields['title_en']!;
      const titleJa = fields['title_ja']!;
      const titleVi = fields['title_vi']!;
      const summaryEn = fields['summary_en']!;
      const summaryJa = fields['summary_ja']!;
      const summaryVi = fields['summary_vi']!;
      const bodyEn = fields['body_en']!;
      const bodyJa = fields['body_ja']!;
      const bodyVi = fields['body_vi']!;

      if (!titleEn.trim()) addError('venue-events.csv', line, 'title_en is required.');
      if (!titleJa.trim()) addError('venue-events.csv', line, 'title_ja is required.');
      if (!titleVi.trim()) addError('venue-events.csv', line, 'title_vi is required.');
      if (!summaryEn.trim()) addError('venue-events.csv', line, 'summary_en is required.');
      if (!summaryJa.trim()) addError('venue-events.csv', line, 'summary_ja is required.');
      if (!summaryVi.trim()) addError('venue-events.csv', line, 'summary_vi is required.');
      if (!bodyEn.trim()) addError('venue-events.csv', line, 'body_en is required.');
      if (!bodyJa.trim()) addError('venue-events.csv', line, 'body_ja is required.');
      if (!bodyVi.trim()) addError('venue-events.csv', line, 'body_vi is required.');

      checkTextRules('venue-events.csv', line, 'title_en', titleEn, 'en');
      checkTextRules('venue-events.csv', line, 'title_ja', titleJa, 'ja');
      checkTextRules('venue-events.csv', line, 'title_vi', titleVi, 'vi', true);
      checkTextRules('venue-events.csv', line, 'summary_en', summaryEn, 'en');
      checkTextRules('venue-events.csv', line, 'summary_ja', summaryJa, 'ja');
      checkTextRules('venue-events.csv', line, 'summary_vi', summaryVi, 'vi', true);
      checkTextRules('venue-events.csv', line, 'body_en', bodyEn, 'en');
      checkTextRules('venue-events.csv', line, 'body_ja', bodyJa, 'ja');
      checkTextRules('venue-events.csv', line, 'body_vi', bodyVi, 'vi', true);

      if (summaryEn.trim()) checkLatinProse('venue-events.csv', line, 'summary_en', summaryEn, 1, 1, 20);
      if (summaryJa.trim()) checkJaProse('venue-events.csv', line, 'summary_ja', summaryJa, 1, 1, 75);
      if (summaryVi.trim()) checkLatinProse('venue-events.csv', line, 'summary_vi', summaryVi, 1, 1, 20);
      if (bodyEn.trim()) checkLatinProse('venue-events.csv', line, 'body_en', bodyEn, 2, 4, 25);
      if (bodyJa.trim()) checkJaProse('venue-events.csv', line, 'body_ja', bodyJa, 2, 4);
      if (bodyVi.trim()) checkLatinProse('venue-events.csv', line, 'body_vi', bodyVi, 2, 4, 25);

      const key = `${venue}\0${yearStr}\0${titleEn}`;
      if (eventKeys.has(key)) {
        addError('venue-events.csv', line, `Duplicate (venue_slug, year, title_en): (${venue}, ${yearStr}, ${titleEn}).`);
      } else {
        eventKeys.add(key);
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
  console.log(
    `horses.csv:        ${horsesCsv?.rows.length ?? 0} rows (US=${horseCountByCountry['US']} [active=${activeCountByCountry['US']}], JP=${horseCountByCountry['JP']} [active=${activeCountByCountry['JP']}])`,
  );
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
