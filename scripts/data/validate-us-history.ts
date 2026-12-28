import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const CSV_FILE = path.join(DATA_DIR, 'venue-events-us.csv');
const VENUES_FILE = path.join(DATA_DIR, 'venues-us.csv');
const GRADED_FILE = path.join(DATA_DIR, 'seasons', '2027', 'us-graded.csv');
const HORSES_FILE = path.join(DATA_DIR, 'horses.csv');
const SHARDS_DIR = path.resolve(process.cwd(), 'scripts', 'data', 'us-history', 'data');

const EXCLUDED_VENUES = new Set(['churchill-downs', 'belmont-park']);

const TOP_12_VENUES = [
  'saratoga',
  'keeneland',
  'santa-anita',
  'del-mar',
  'pimlico',
  'gulfstream-park',
  'oaklawn-park',
  'aqueduct',
  'arlington-park',
  'monmouth-park',
  'laurel-park',
  'fair-grounds',
] as const;

const TOP_12_SET = new Set<string>(TOP_12_VENUES);

// Documented exceptions ONLY when no open source provides a verifiable founding year.
// Do NOT guess founding years; record details in ../reports/us-history.md.
const UNKNOWN_FOUNDING_ALLOWLIST = new Set<string>([
  'oneida-county-fair',
  'arapahoe-park',
  'eastern-montana-fairgrounds',
  'fair-meadows',
  'sweetwater-downs',
]);

const EXPECTED_HEADERS = [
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
];

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const URL_RE = /^https?:\/\/[^\s]+$/;
const YEAR_RE = /^\d{4}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const JA_SCRIPT_RE = /[\u3040-\u309f\u30a0-\u30ff\u4e00-\u9fff]/;
const EVENT_KINDS = new Set(['founding', 'record', 'victory', 'shock', 'building']);

const BLOCKED_DOMAIN_RE =
  /(?:^|\/\/|\.)(?:toba\.org|bloodhorse\.com|equibase\.com|paulickreport\.com|twinspires\.com|ftboa\.com|brisnet\.com|theracingbiz\.com|nyra\.com)(?:\/|$)/i;

const BANNED_CLICHES: Array<{ label: string; re: RegExp }> = [
  { label: 'siêu ngựa', re: /siêu ngựa/i },
  { label: 'lẫy lừng', re: /lẫy lừng/i },
  { label: 'định mệnh', re: /định mệnh/i },
  { label: 'enduring fixture', re: /enduring fixture/i },
  { label: 'anchor racing culture', re: /anchor racing culture/i },
];

const BANNED_VI_JOCKEY_RE = /(?:kỵ sĩ|tay nài|nài thủ)/i;
const BANNED_US_HOTY_RE = /\bU\.?S\.?\s+Horse of the Year\b/i;
const BANNED_ROMANIZED_TRACK_RE = /\b(?:Ohi|Mombetsu)\b/;
const BANNED_VI_HORSE_PRONOUN_RE = /\b(?:anh ấy|cậu ấy|cô ấy)\b/i;

const SUPERLATIVE_EN_RE = /\b(?:first|only|record)\b/i;
const SUPERLATIVE_VI_RE = /(?:đầu tiên|duy nhất|kỷ lục)/i;
const SUPERLATIVE_JA_RE = /(?:唯一|記録|初めて|史上初|初の|最初)/;

const CLOSURE_EN_RE = /\b(?:closed|closes|closing|shut down|ceased|ended live racing|final race|final day|final meeting|last race|last meeting|demolished|permanently)\b/i;
const CLOSURE_VI_RE = /(?:đóng cửa|ngừng hoạt động|chấm dứt|cuối cùng|phá dỡ|dừng hẳn)/i;

interface ParsedRow {
  line: number;
  fields: Record<string, string>;
}

interface ParsedCsv {
  headers: string[];
  rows: ParsedRow[];
}

interface ShardEvent {
  venue_slug: string;
  year: string | number;
  on_date?: string;
  kind: string;
  title_en: string;
  title_ja: string;
  title_vi: string;
  summary_en: string;
  summary_ja: string;
  summary_vi: string;
  body_en: string;
  body_ja: string;
  body_vi: string;
  featured: string | boolean;
  horse_slugs?: string;
  source_url: string;
  second_source_url?: string;
  narrowed_scope_note?: string;
  is_closure?: boolean;
  source_note?: string;
}

const errors: string[] = [];
const warnings: string[] = [];

function addError(file: string, line: number | null, message: string): void {
  const prefix = line !== null ? `${file}:${line}` : file;
  errors.push(`${prefix}: ${message}`);
}

function addWarning(file: string, line: number | null, message: string): void {
  const prefix = line !== null ? `${file}:${line}` : file;
  warnings.push(`${prefix}: ${message}`);
}

function parseRfc4180(
  fileLabel: string,
  rawBytes: Buffer,
  expectedHeaders?: string[],
): ParsedCsv | null {
  if (rawBytes.length >= 3 && rawBytes[0] === 0xef && rawBytes[1] === 0xbb && rawBytes[2] === 0xbf) {
    addError(fileLabel, 1, 'File contains UTF-8 BOM (must be UTF-8 without BOM).');
  }

  const text = rawBytes.toString('utf8');
  if (text.includes('\r')) {
    addError(fileLabel, null, 'File contains CR/CRLF line endings (must use LF only).');
  }
  if (fileLabel === 'venue-events-us.csv' && !text.endsWith('\n')) {
    addError(fileLabel, null, 'File must end with trailing LF newline.');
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
      addError(fileLabel, line, `Unexpected character "${ch}" after closing quote.`);
      fieldJustClosed = false;
    }

    if (ch === '"') {
      if (field.length > 0) {
        addError(fileLabel, line, 'Unexpected quote inside unquoted field.');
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
    addError(fileLabel, recordStartLine, 'Unterminated quoted field at end of file.');
    return null;
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    records.push({ startLine: recordStartLine, values: row });
  }

  if (records.length === 0) {
    addError(fileLabel, 1, 'CSV file is empty.');
    return null;
  }

  const headers = records[0]!.values;
  if (expectedHeaders) {
    if (headers.length !== expectedHeaders.length || headers.some((h, idx) => h !== expectedHeaders[idx])) {
      addError(
        fileLabel,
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
      addError(fileLabel, rec.startLine, 'Empty blank line in CSV.');
      continue;
    }
    if (rec.values.length !== headers.length) {
      addError(fileLabel, rec.startLine, `Expected ${headers.length} columns, got ${rec.values.length}.`);
      continue;
    }
    const fields: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      fields[headers[c]!] = rec.values[c]!;
    }
    rows.push({ line: rec.startLine, fields });
  }

  return { headers, rows };
}

function loadCsv(fullPath: string, label: string, expectedHeaders?: string[]): ParsedCsv | null {
  if (!fs.existsSync(fullPath)) {
    addError(label, null, `Missing file: ${fullPath}`);
    return null;
  }
  return parseRfc4180(label, fs.readFileSync(fullPath), expectedHeaders);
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
  return trimmed.split(/[.!?]+(?:\s+|$)/).filter((p) => p.trim().length > 0);
}

function splitSentencesSmart(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const protectedText = trimmed.replace(
    /\b(?:Mr|Mrs|Ms|Dr|St|Jr|Sr|vs|No|U\.S|Inc|Ltd|Corp)\./g,
    (m) => m.replaceAll('.', '\u2024'),
  );
  return protectedText.split(/[.!?]+(?:\s+|$)/).filter((p) => p.trim().length > 0);
}

function splitJapaneseSentences(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  return trimmed.split(/[。！？]+/).filter((p) => p.trim().length > 0);
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

function hasPoliteJapaneseEnding(text: string): boolean {
  const trimmed = text.trim().replace(/[。！？]+$/, '');
  return /(?:です|ます|ました|でした|ません|ませんでした|ましょう|でしょう)$/.test(trimmed);
}

function loadShardMetadata(): {
  metaByKey: Map<string, ShardEvent>;
  shardFiles: string[];
  unknownFounding: Array<{ venue_slug: string; reason: string }>;
} {
  const metaByKey = new Map<string, ShardEvent>();
  const unknownFounding: Array<{ venue_slug: string; reason: string }> = [];
  if (!fs.existsSync(SHARDS_DIR)) {
    return { metaByKey, shardFiles: [], unknownFounding };
  }
  const shardFiles = fs
    .readdirSync(SHARDS_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort();
  for (const file of shardFiles) {
    const raw = JSON.parse(fs.readFileSync(path.join(SHARDS_DIR, file), 'utf8')) as
      | ShardEvent[]
      | { events?: ShardEvent[]; unknown_founding?: Array<{ venue_slug: string; reason: string }> };
    const events = Array.isArray(raw) ? raw : (raw.events ?? []);
    if (!Array.isArray(raw) && Array.isArray(raw.unknown_founding)) {
      for (const u of raw.unknown_founding) unknownFounding.push(u);
    }
    for (const ev of events) {
      const key = `${ev.venue_slug}\0${String(ev.year)}\0${ev.title_en}`;
      metaByKey.set(key, ev);
    }
  }
  return { metaByKey, shardFiles, unknownFounding };
}

function main(): void {
  const checkJson = !process.argv.includes('--no-json-check');

  const venuesCsv = loadCsv(VENUES_FILE, 'venues-us.csv');
  const gradedCsv = loadCsv(GRADED_FILE, 'us-graded.csv');
  const horsesCsv = loadCsv(HORSES_FILE, 'horses.csv');
  const eventsCsv = loadCsv(CSV_FILE, 'venue-events-us.csv', EXPECTED_HEADERS);

  const allowedVenues = new Set<string>();
  const closedVenues = new Set<string>();
  if (venuesCsv) {
    for (const { fields } of venuesCsv.rows) {
      const slug = fields['slug']!;
      if (EXCLUDED_VENUES.has(slug)) continue;
      allowedVenues.add(slug);
      if (fields['status'] === 'closed') closedVenues.add(slug);
    }
  }

  const otherGradedVenues = new Set<string>();
  if (gradedCsv) {
    for (const { fields } of gradedCsv.rows) {
      const slug = fields['venue_slug']!;
      if (EXCLUDED_VENUES.has(slug) || TOP_12_SET.has(slug)) continue;
      if (allowedVenues.has(slug)) otherGradedVenues.add(slug);
    }
  }

  const horseSlugs = new Set<string>();
  if (horsesCsv) {
    for (const { fields } of horsesCsv.rows) {
      horseSlugs.add(fields['slug']!);
    }
  }

  const { metaByKey, shardFiles, unknownFounding } = loadShardMetadata();

  const eventCountByVenue: Record<string, number> = {};
  const foundingYearsByVenue = new Map<string, number[]>();
  const closureCountByVenue: Record<string, number> = {};
  const allYearsByVenue = new Map<string, number[]>();
  const eventKeys = new Set<string>();
  let recordOrSuperlativeCount = 0;
  let twoSourceVerifiedCount = 0;
  let narrowedScopeCount = 0;

  for (const v of allowedVenues) {
    eventCountByVenue[v] = 0;
    foundingYearsByVenue.set(v, []);
    closureCountByVenue[v] = 0;
    allYearsByVenue.set(v, []);
  }

  if (eventsCsv) {
    for (const { line, fields } of eventsCsv.rows) {
      const venue = fields['venue_slug']!;
      if (EXCLUDED_VENUES.has(venue)) {
        addError('venue-events-us.csv', line, `Excluded venue "${venue}" must not appear in venue-events-us.csv.`);
      } else if (!allowedVenues.has(venue)) {
        addError('venue-events-us.csv', line, `Unknown venue_slug "${venue}".`);
      } else {
        eventCountByVenue[venue] = (eventCountByVenue[venue] ?? 0) + 1;
      }

      const yearStr = fields['year']!;
      let yearNum = NaN;
      if (!YEAR_RE.test(yearStr)) {
        addError('venue-events-us.csv', line, `Invalid year "${yearStr}".`);
      } else {
        yearNum = Number.parseInt(yearStr, 10);
        if (yearNum < 1750 || yearNum > 2027) {
          addError('venue-events-us.csv', line, `Out-of-range year "${yearStr}".`);
        } else if (allowedVenues.has(venue)) {
          allYearsByVenue.get(venue)!.push(yearNum);
        }
      }

      const onDate = fields['on_date']!;
      if (onDate !== '') {
        const check = isValidDate(onDate);
        if (!check.valid) {
          addError('venue-events-us.csv', line, `Invalid calendar date on_date "${onDate}".`);
        } else if (Number.isFinite(yearNum) && check.year !== yearNum) {
          addError('venue-events-us.csv', line, `on_date year (${check.year}) does not match year (${yearNum}).`);
        }
      }

      const kind = fields['kind']!;
      if (!EVENT_KINDS.has(kind)) {
        addError('venue-events-us.csv', line, `Invalid kind "${kind}".`);
      } else if (kind === 'founding' && allowedVenues.has(venue) && Number.isFinite(yearNum)) {
        foundingYearsByVenue.get(venue)!.push(yearNum);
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

      for (const [col, val] of [
        ['title_en', titleEn],
        ['title_ja', titleJa],
        ['title_vi', titleVi],
        ['summary_en', summaryEn],
        ['summary_ja', summaryJa],
        ['summary_vi', summaryVi],
        ['body_en', bodyEn],
        ['body_ja', bodyJa],
        ['body_vi', bodyVi],
      ] as const) {
        if (!val.trim()) {
          addError('venue-events-us.csv', line, `${col} is required.`);
        }
        if (val.includes('\u2014') || val.includes('\u2013')) {
          addError('venue-events-us.csv', line, `${col} contains em-dash or en-dash.`);
        }
        if (val !== val.trim()) {
          addError('venue-events-us.csv', line, `${col} has leading or trailing whitespace.`);
        }
        for (const cliché of BANNED_CLICHES) {
          if (cliché.re.test(val)) {
            addError('venue-events-us.csv', line, `${col} contains banned cliché "${cliché.label}".`);
          }
        }
        if (BANNED_ROMANIZED_TRACK_RE.test(val)) {
          addError('venue-events-us.csv', line, `${col} contains banned romanization ("Ohi"/"Mombetsu").`);
        }
      }

      if (titleJa.trim() && !JA_SCRIPT_RE.test(titleJa)) {
        addError('venue-events-us.csv', line, 'title_ja does not contain Japanese script.');
      }
      if (summaryJa.trim() && !JA_SCRIPT_RE.test(summaryJa)) {
        addError('venue-events-us.csv', line, 'summary_ja does not contain Japanese script.');
      }
      if (bodyJa.trim() && !JA_SCRIPT_RE.test(bodyJa)) {
        addError('venue-events-us.csv', line, 'body_ja does not contain Japanese script.');
      }

      // Terminology checks
      for (const [col, val] of [
        ['title_vi', titleVi],
        ['summary_vi', summaryVi],
        ['body_vi', bodyVi],
      ] as const) {
        if (BANNED_VI_JOCKEY_RE.test(val)) {
          addError('venue-events-us.csv', line, `${col} contains banned jockey term (use "nài ngựa").`);
        }
        if (BANNED_VI_HORSE_PRONOUN_RE.test(val)) {
          addError('venue-events-us.csv', line, `${col} contains banned horse pronoun (use name, "chú ngựa", or "cô ngựa").`);
        }
      }
      for (const [col, val] of [
        ['title_en', titleEn],
        ['summary_en', summaryEn],
        ['body_en', bodyEn],
      ] as const) {
        if (BANNED_US_HOTY_RE.test(val)) {
          addError('venue-events-us.csv', line, `${col} uses "US Horse of the Year" (use "American Horse of the Year").`);
        }
      }

      // Duplicate key check
      const key = `${venue}\0${yearStr}\0${titleEn}`;
      if (eventKeys.has(key)) {
        addError('venue-events-us.csv', line, `Duplicate (venue_slug, year, title_en): (${venue}, ${yearStr}, ${titleEn}).`);
      } else {
        eventKeys.add(key);
      }

      // Summary checks: strictly 1 sentence, < 20 words (<= 19) for EN/VI
      for (const [col, val] of [
        ['summary_en', summaryEn],
        ['summary_vi', summaryVi],
      ] as const) {
        const sStrict = splitSentencesStrict(val);
        const sSmart = splitSentencesSmart(val);
        if (sSmart.length !== 1 || sStrict.length !== 1) {
          addError(
            'venue-events-us.csv',
            line,
            `${col} must be exactly 1 sentence without ambiguous periods (strict=${sStrict.length}, smart=${sSmart.length}).`,
          );
        }
        const words = countWords(val);
        if (words >= 20) {
          addError('venue-events-us.csv', line, `${col} has ${words} words (must be < 20 words).`);
        }
      }

      if (summaryJa.trim()) {
        if (!/[。！？]$/.test(summaryJa.trim())) {
          addError('venue-events-us.csv', line, 'summary_ja must end with Japanese sentence punctuation (。).');
        }
        const jaSents = splitJapaneseSentences(summaryJa);
        if (jaSents.length !== 1) {
          addError('venue-events-us.csv', line, `summary_ja has ${jaSents.length} sentences (must be 1).`);
        }
        if (!hasPoliteJapaneseEnding(summaryJa)) {
          addError('venue-events-us.csv', line, 'summary_ja must use polite です・ます form.');
        }
        if (summaryJa.trim().length > 65) {
          addError('venue-events-us.csv', line, `summary_ja length ${summaryJa.trim().length} chars exceeds concise limit (65 chars).`);
        }
      }

      // Body checks: 2-4 sentences, each sentence < 25 words (<= 24) for EN/VI
      for (const [col, val] of [
        ['body_en', bodyEn],
        ['body_vi', bodyVi],
      ] as const) {
        const sStrict = splitSentencesStrict(val);
        const sSmart = splitSentencesSmart(val);
        if (sSmart.length < 2 || sSmart.length > 4) {
          addError('venue-events-us.csv', line, `${col} has ${sSmart.length} sentences (must be 2-4).`);
        } else if (sStrict.length !== sSmart.length) {
          addError(
            'venue-events-us.csv',
            line,
            `${col} has ambiguous period abbreviations (strict=${sStrict.length}, smart=${sSmart.length}).`,
          );
        }
        for (let i = 0; i < sSmart.length; i++) {
          const wc = countWords(sSmart[i]!);
          if (wc >= 25) {
            addError(
              'venue-events-us.csv',
              line,
              `${col} sentence ${i + 1} has ${wc} words (must be < 25 words): "${sSmart[i]!.slice(0, 60)}..."`,
            );
          }
        }
      }

      if (bodyJa.trim()) {
        if (!/[。！？]$/.test(bodyJa.trim())) {
          addError('venue-events-us.csv', line, 'body_ja must end with Japanese sentence punctuation (。).');
        }
        const jaSents = splitJapaneseSentences(bodyJa);
        if (jaSents.length < 2 || jaSents.length > 4) {
          addError('venue-events-us.csv', line, `body_ja has ${jaSents.length} sentences (must be 2-4).`);
        }
        for (let i = 0; i < jaSents.length; i++) {
          if (!hasPoliteJapaneseEnding(jaSents[i]!)) {
            addError(
              'venue-events-us.csv',
              line,
              `body_ja sentence ${i + 1} must use polite です・ます form: "${jaSents[i]!}"`,
            );
          }
        }
      }

      // Featured boolean
      if (!isBool(fields['featured']!)) {
        addError('venue-events-us.csv', line, `Invalid featured boolean "${fields['featured']}".`);
      }

      // horse_slugs FK check
      const hs = fields['horse_slugs']!;
      if (hs !== '') {
        const parts = hs.split(';');
        const seen = new Set<string>();
        for (const slug of parts) {
          if (!slug || !SLUG_RE.test(slug)) {
            addError('venue-events-us.csv', line, `Invalid horse_slug "${slug}" in horse_slugs.`);
          } else if (!horseSlugs.has(slug)) {
            addError('venue-events-us.csv', line, `Unknown horse_slug "${slug}" in horse_slugs.`);
          } else if (seen.has(slug)) {
            addError('venue-events-us.csv', line, `Duplicate horse_slug "${slug}" in horse_slugs.`);
          }
          seen.add(slug);
        }
      }

      // source_url check
      const sourceUrl = fields['source_url']!;
      if (!URL_RE.test(sourceUrl)) {
        addError('venue-events-us.csv', line, `Invalid source_url "${sourceUrl}".`);
      } else if (BLOCKED_DOMAIN_RE.test(sourceUrl)) {
        addError('venue-events-us.csv', line, `Blocked domain in source_url "${sourceUrl}".`);
      }

      // Track closure events for closed venues
      const meta = metaByKey.get(key);
      if (allowedVenues.has(venue) && closedVenues.has(venue)) {
        const isClosure =
          meta?.is_closure === true ||
          (kind !== 'founding' &&
            (CLOSURE_EN_RE.test(`${titleEn} ${summaryEn}`) || CLOSURE_VI_RE.test(`${titleVi} ${summaryVi}`)));
        if (isClosure) {
          closureCountByVenue[venue] = (closureCountByVenue[venue] ?? 0) + 1;
        }
      }

      // 2-source rule for record / "first" / "only" claims
      const enCombined = `${titleEn} ${summaryEn} ${bodyEn}`;
      const viCombined = `${titleVi} ${summaryVi} ${bodyVi}`;
      const jaCombined = `${titleJa} ${summaryJa} ${bodyJa}`;
      const isSuperlative =
        kind === 'record' ||
        SUPERLATIVE_EN_RE.test(enCombined) ||
        SUPERLATIVE_VI_RE.test(viCombined) ||
        SUPERLATIVE_JA_RE.test(jaCombined);

      if (isSuperlative) {
        recordOrSuperlativeCount++;
        if (checkJson && shardFiles.length > 0) {
          if (!meta) {
            addError('venue-events-us.csv', line, `Missing shard metadata for superlative/record row (${venue}, ${yearStr}, "${titleEn}").`);
          } else {
            const second = (meta.second_source_url ?? '').trim();
            const note = (meta.narrowed_scope_note ?? '').trim();
            if (second) {
              if (!URL_RE.test(second)) {
                addError('venue-events-us.csv', line, `Invalid second_source_url "${second}".`);
              } else if (BLOCKED_DOMAIN_RE.test(second)) {
                addError('venue-events-us.csv', line, `Blocked domain in second_source_url "${second}".`);
              } else if (second === sourceUrl) {
                addError('venue-events-us.csv', line, `second_source_url must differ from source_url.`);
              } else {
                twoSourceVerifiedCount++;
              }
            } else if (note && kind !== 'record') {
              narrowedScopeCount++;
            } else {
              addError(
                'venue-events-us.csv',
                line,
                `Row makes a "first/only/record" claim (kind=${kind}) without distinct second_source_url (or narrowed_scope_note if non-superlative).`,
              );
            }
          }
        }
      }
    }

    // Coverage checks
    for (const v of allowedVenues) {
      const fYears = foundingYearsByVenue.get(v) ?? [];
      if (fYears.length < 1 && !UNKNOWN_FOUNDING_ALLOWLIST.has(v)) {
        addError('venue-events-us.csv', null, `Venue "${v}" is missing a founding event.`);
      }
    }

    for (const v of TOP_12_VENUES) {
      const cnt = eventCountByVenue[v] ?? 0;
      if (cnt < 8) {
        addError('venue-events-us.csv', null, `Top-12 venue "${v}" needs >= 8 events, found ${cnt}.`);
      }
      const years = allYearsByVenue.get(v) ?? [];
      if (years.length > 0) {
        const minY = Math.min(...years);
        const maxY = Math.max(...years);
        if (maxY - minY < 40) {
          addWarning('venue-events-us.csv', null, `Top-12 venue "${v}" spans only ${minY}-${maxY} (<40 years).`);
        }
      }
    }

    for (const v of otherGradedVenues) {
      const cnt = eventCountByVenue[v] ?? 0;
      if (cnt < 4) {
        addError('venue-events-us.csv', null, `Graded venue "${v}" needs >= 4 events, found ${cnt}.`);
      }
    }

    for (const v of closedVenues) {
      const cnt = closureCountByVenue[v] ?? 0;
      if (cnt < 1) {
        addError('venue-events-us.csv', null, `Closed venue "${v}" is missing a closure event.`);
      }
    }
  }

  console.log('=== US Venue History Validation Summary ===');
  console.log(`Target venues (excl. Churchill/Belmont): ${allowedVenues.size}`);
  console.log(`Top 12 major venues:                     ${TOP_12_VENUES.length}`);
  console.log(`Other graded venues:                     ${otherGradedVenues.size}`);
  console.log(`Closed venues:                           ${closedVenues.size}`);
  console.log(`Total events in venue-events-us.csv:     ${eventsCsv?.rows.length ?? 0}`);
  console.log(`Record/superlative rows checked:         ${recordOrSuperlativeCount} (2-source: ${twoSourceVerifiedCount}, narrowed: ${narrowedScopeCount})`);
  if (unknownFounding.length > 0) {
    console.log(`Unknown founding documented in shards:   ${unknownFounding.length}`);
  }

  if (eventsCsv) {
    console.log('\nTop 12 venues:');
    for (const v of TOP_12_VENUES) {
      const years = allYearsByVenue.get(v) ?? [];
      const span = years.length ? `${Math.min(...years)}-${Math.max(...years)}` : '-';
      const closedTag = closedVenues.has(v) ? ` [closed:${closureCountByVenue[v]}]` : '';
      console.log(`  ${v.padEnd(20)} ${String(eventCountByVenue[v] ?? 0).padStart(2)} events  (${span})${closedTag}`);
    }
    console.log('\nOther graded venues:');
    for (const v of Array.from(otherGradedVenues).sort()) {
      console.log(`  ${v.padEnd(26)} ${String(eventCountByVenue[v] ?? 0).padStart(2)} events`);
    }
    console.log('\nClosed venues:');
    for (const v of Array.from(closedVenues).sort()) {
      console.log(`  ${v.padEnd(24)} ${String(eventCountByVenue[v] ?? 0).padStart(2)} events (founding:${foundingYearsByVenue.get(v)?.length ?? 0}, closure:${closureCountByVenue[v] ?? 0})`);
    }
  }

  if (warnings.length > 0) {
    console.warn(`\nWarnings (${warnings.length}):`);
    for (const w of warnings) console.warn(`  - ${w}`);
  }

  if (errors.length > 0) {
    console.error(`\nFAILED with ${errors.length} error(s):`);
    for (const e of errors.slice(0, 120)) console.error(`  - ${e}`);
    if (errors.length > 120) {
      console.error(`  ... and ${errors.length - 120} more error(s).`);
    }
    process.exit(1);
  }

  console.log('\nOK: All US venue history checks passed.');
}

main();
