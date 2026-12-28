import fs from 'node:fs';
import path from 'node:path';
import { parseCsv } from './csv.ts';

const VENUE_HEADERS = [
  'slug',
  'name_en',
  'name_ja',
  'country',
  'region',
  'timezone',
  'lat',
  'lng',
  'surface',
  'direction',
  'discipline',
  'organiser',
  'status',
  'circumference_m',
  'source_url',
] as const;

const SEASON_HEADERS = [
  'slug',
  'name_en',
  'name_ja',
  'venue_slug',
  'on_date',
  'date_status',
  'grade',
  'pending_grade',
  'surface',
  'distance_m',
  'obstacle',
  'start_local',
  'source_url',
] as const;

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const URL_RE = /^https?:\/\/\S+$/;
const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/**
 * Verified non-weekend 2027 JRA racing dates directly from official 2027 JRA sources:
 * - 2027-01-04 (Mon): Opening Kimpai / Junior Cup card (jyusyo.html + listed.pdf)
 * - 2027-01-11 (Mon): Coming of Age Day national holiday (Shinzan Kinen + New Year Stakes)
 * - 2027-03-08 (Mon): Nakayama Himba Stakes (jyusyo.html — Monday card in official schedule)
 * - 2027-03-22 (Mon): Vernal Equinox Day observed holiday (Aichi Hai, jyusyo.html)
 * - 2027-09-20 (Mon): Respect for the Aged Day national holiday (Kobe Shimbun Hai, jyusyo.html)
 * - 2027-10-11 (Mon): Sports Day national holiday (Swan Stakes, jyusyo.html)
 * - 2027-10-18 (Mon): Tentative ISO-week shift of 2026-10-12 Sports Day (October Stakes, listed.pdf)
 * - 2027-11-29 (Mon): Capital Stakes (jyusyo.html — Monday card in official schedule)
 * - 2027-12-28 (Tue): Hopeful Stakes year-end card (jyusyo.html)
 */
const JRA_NON_WEEKEND_DATES = new Set([
  '2027-01-04',
  '2027-01-11',
  '2027-03-08',
  '2027-03-22',
  '2027-09-20',
  '2027-10-11',
  '2027-10-18',
  '2027-11-29',
  '2027-12-28',
]);

const errors: string[] = [];
const notes: string[] = [];

function fail(ctx: string, msg: string): void {
  errors.push(`${ctx}: ${msg}`);
}

function readStrictCsv(filePath: string, expectedHeaders: readonly string[]) {
  const rel = path.relative(process.cwd(), filePath);
  if (!fs.existsSync(filePath)) {
    fail(rel, 'file not found');
    return [];
  }
  const buf = fs.readFileSync(filePath);
  const text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  let parsed;
  try {
    parsed = parseCsv(text, { rejectBom: true, rejectCrlf: true });
  } catch (err) {
    fail(rel, (err as Error).message);
    return [];
  }
  if (!text.endsWith('\n')) {
    fail(rel, 'missing trailing LF newline');
  }
  if (
    parsed.headers.length !== expectedHeaders.length ||
    parsed.headers.some((h, i) => h !== expectedHeaders[i])
  ) {
    fail(
      rel,
      `header mismatch: got [${parsed.headers.join(',')}], expected [${expectedHeaders.join(',')}]`,
    );
  }
  return parsed.rows;
}

function isValidRealDate2027(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y !== 2027) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === mo && dt.getUTCDate() === d;
}

function weekdayUtc(onDate: string): number {
  const [y, mo, d] = onDate.split('-').map(Number);
  return new Date(Date.UTC(y!, mo! - 1, d!)).getUTCDay();
}

// === 1. Validate data/venues.csv ===
const venuesPath = path.resolve('data/venues.csv');
const venueRows = readStrictCsv(venuesPath, VENUE_HEADERS);
const venueBySlug = new Map<string, Record<string, string>>();
const organiserCounts: Record<string, number> = { JRA: 0, NAR: 0, US: 0 };

const COUNTRY_ENUM = new Set(['US', 'JP']);
const VENUE_SURFACE_ENUM = new Set(['dirt', 'turf', 'synthetic']);
const DIRECTION_ENUM = new Set(['left', 'right', 'straight']);
const DISCIPLINE_ENUM = new Set(['gallop', 'harness', 'banei']);
const ORGANISER_ENUM = new Set(['JRA', 'NAR', 'US']);
const STATUS_ENUM = new Set(['active', 'seasonal', 'suspended', 'closed']);
const US_TIMEZONES = new Set(['America/Kentucky/Louisville', 'America/New_York']);

for (let i = 0; i < venueRows.length; i++) {
  const r = venueRows[i]!;
  const ctx = `data/venues.csv line ${i + 2} (${r.slug})`;

  if (!SLUG_RE.test(r.slug!)) fail(ctx, `invalid slug "${r.slug}"`);
  if (r.slug!.includes('racecourse')) fail(ctx, `slug must not contain "racecourse"`);
  if (venueBySlug.has(r.slug!)) fail(ctx, `duplicate venue slug "${r.slug}"`);
  venueBySlug.set(r.slug!, r);

  if (!r.name_en) fail(ctx, 'empty name_en');
  if (!r.region) fail(ctx, 'empty region');
  if (!COUNTRY_ENUM.has(r.country!)) fail(ctx, `invalid country "${r.country}"`);
  {
    const parts = (r.surface ?? '').split(';');
    const seen = new Set<string>();
    if (parts.length === 0 || parts.some((p) => !VENUE_SURFACE_ENUM.has(p))) {
      fail(ctx, `invalid surface "${r.surface}"`);
    } else {
      for (const p of parts) {
        if (seen.has(p)) {
          fail(ctx, `duplicate surface "${p}" in "${r.surface}"`);
          break;
        }
        seen.add(p);
      }
    }
  }
  if (!DIRECTION_ENUM.has(r.direction!)) fail(ctx, `invalid direction "${r.direction}"`);
  if (!DISCIPLINE_ENUM.has(r.discipline!)) fail(ctx, `invalid discipline "${r.discipline}"`);
  if (!ORGANISER_ENUM.has(r.organiser!)) fail(ctx, `invalid organiser "${r.organiser}"`);
  else organiserCounts[r.organiser!] = (organiserCounts[r.organiser!] ?? 0) + 1;
  if (!STATUS_ENUM.has(r.status!)) fail(ctx, `invalid status "${r.status}"`);

  if (r.country === 'JP' && r.timezone !== 'Asia/Tokyo') {
    fail(ctx, `unexpected JP timezone "${r.timezone}"`);
  }
  if (r.country === 'US' && !US_TIMEZONES.has(r.timezone!)) {
    fail(ctx, `unexpected US timezone "${r.timezone}"`);
  }
  if (r.country === 'JP' && r.organiser === 'US') {
    fail(ctx, 'country JP conflicts with organiser US');
  }
  if (r.country === 'US' && r.organiser !== 'US') {
    fail(ctx, `country US conflicts with organiser ${r.organiser}`);
  }

  const lat = Number(r.lat);
  const lng = Number(r.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    fail(ctx, `invalid coordinates (${r.lat}, ${r.lng})`);
  } else if (r.country === 'JP') {
    if (lat < 24 || lat > 46 || lng < 122 || lng > 146) {
      fail(ctx, `JP coordinates out of bounds: (${lat}, ${lng})`);
    }
  } else if (r.country === 'US') {
    if (lat < 24 || lat > 50 || lng < -125 || lng > -66) {
      fail(ctx, `US coordinates out of bounds: (${lat}, ${lng})`);
    }
  }

  if (r.circumference_m !== '') {
    const circ = Number(r.circumference_m);
    if (!Number.isInteger(circ) || circ <= 0) {
      fail(ctx, `invalid circumference_m "${r.circumference_m}"`);
    }
  }

  if (!URL_RE.test(r.source_url!)) fail(ctx, `invalid source_url "${r.source_url}"`);
}

for (const anchor of ['churchill-downs', 'belmont-park', 'tokyo', 'nakayama']) {
  if (!venueBySlug.has(anchor)) fail('data/venues.csv', `missing anchor venue "${anchor}"`);
}
if (organiserCounts.JRA !== 10) fail('data/venues.csv', `expected 10 JRA venues, got ${organiserCounts.JRA}`);
if (organiserCounts.NAR !== 15) fail('data/venues.csv', `expected 15 NAR venues, got ${organiserCounts.NAR}`);
if (organiserCounts.US !== 2) fail('data/venues.csv', `expected 2 US venues, got ${organiserCounts.US}`);

// === 2. Validate season CSVs ===
const DATE_STATUS_ENUM = new Set(['confirmed', 'tentative']);
const GRADE_ENUM = new Set(['G1', 'G2', 'G3', 'L']);
const PENDING_GRADE_ENUM = new Set(['', 'G1', 'G2', 'G3']);
const RACE_SURFACE_ENUM = new Set(['dirt', 'turf', 'synthetic', 'jump']);
const BOOL_ENUM = new Set(['true', 'false']);

const SEASON_SPECS = [
  { file: 'data/seasons/2027/jra-graded.csv', expectedOrganiser: 'JRA', expectedCount: 141 },
  { file: 'data/seasons/2027/jra-listed.csv', expectedOrganiser: 'JRA', expectedCount: 62 },
  { file: 'data/seasons/2027/nar-dirt.csv', expectedOrganiser: 'NAR', expectedCount: 46 },
  { file: 'data/seasons/2027/us-graded.csv', expectedOrganiser: 'US', expectedCount: 2 },
] as const;

const globalRaceSlugs = new Map<string, string>();
const allRaces = new Map<string, Record<string, string>>();
const countsByFile: Record<string, number> = {};
const gradedBreakdown: Record<string, Record<string, number>> = { flat: {}, jump: {} };
const narBreakdown: Record<string, number> = {};
const listedStatus: Record<string, number> = { confirmed: 0, tentative: 0 };

for (const spec of SEASON_SPECS) {
  const rows = readStrictCsv(path.resolve(spec.file), SEASON_HEADERS);
  countsByFile[spec.file] = rows.length;
  if (rows.length !== spec.expectedCount) {
    fail(spec.file, `expected ${spec.expectedCount} rows, got ${rows.length}`);
  }

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    const ctx = `${spec.file} line ${i + 2} (${r.slug})`;

    if (!SLUG_RE.test(r.slug!)) fail(ctx, `invalid slug "${r.slug}"`);
    const prevFile = globalRaceSlugs.get(r.slug!);
    if (prevFile) {
      fail(ctx, `duplicate race slug "${r.slug}" (already in ${prevFile})`);
    } else {
      globalRaceSlugs.set(r.slug!, spec.file);
    }
    allRaces.set(r.slug!, r);

    if (!r.name_en) fail(ctx, 'empty name_en');

    const venue = venueBySlug.get(r.venue_slug!);
    if (!venue) {
      fail(ctx, `unknown venue_slug "${r.venue_slug}"`);
    } else if (venue.organiser !== spec.expectedOrganiser) {
      fail(
        ctx,
        `venue "${r.venue_slug}" belongs to ${venue.organiser}, expected ${spec.expectedOrganiser}`,
      );
    }

    if (!isValidRealDate2027(r.on_date!)) {
      fail(ctx, `invalid 2027 date "${r.on_date}"`);
    } else {
      const dow = weekdayUtc(r.on_date!);
      if (spec.expectedOrganiser === 'JRA') {
        if (dow !== 0 && dow !== 6 && !JRA_NON_WEEKEND_DATES.has(r.on_date!)) {
          fail(ctx, `unexpected non-weekend JRA date ${r.on_date} (dow=${dow})`);
        }
      } else if (spec.expectedOrganiser === 'US') {
        if (dow !== 6) {
          fail(ctx, `expected Saturday for US featured race, got ${r.on_date} (dow=${dow})`);
        }
      }
    }

    if (!DATE_STATUS_ENUM.has(r.date_status!)) {
      fail(ctx, `invalid date_status "${r.date_status}"`);
    }
    if (!GRADE_ENUM.has(r.grade!)) {
      fail(ctx, `invalid grade "${r.grade}"`);
    }
    if (!PENDING_GRADE_ENUM.has(r.pending_grade!)) {
      fail(ctx, `invalid pending_grade "${r.pending_grade}"`);
    }
    if (!RACE_SURFACE_ENUM.has(r.surface!)) {
      fail(ctx, `invalid surface "${r.surface}"`);
    }
    if (!BOOL_ENUM.has(r.obstacle!)) {
      fail(ctx, `invalid obstacle boolean "${r.obstacle}"`);
    }
    if ((r.obstacle === 'true') !== (r.surface === 'jump')) {
      fail(ctx, `obstacle=${r.obstacle} inconsistent with surface=${r.surface}`);
    }

    const dist = Number(r.distance_m);
    if (!Number.isInteger(dist) || dist < 800 || dist > 5000) {
      fail(ctx, `invalid distance_m "${r.distance_m}"`);
    }

    if (r.start_local !== '' && !TIME_RE.test(r.start_local!)) {
      fail(ctx, `invalid start_local "${r.start_local}"`);
    }
    if (!URL_RE.test(r.source_url!)) {
      fail(ctx, `invalid source_url "${r.source_url}"`);
    }

    if (spec.file.endsWith('jra-graded.csv')) {
      const bucket = r.obstacle === 'true' ? 'jump' : 'flat';
      gradedBreakdown[bucket]![r.grade!] = (gradedBreakdown[bucket]![r.grade!] ?? 0) + 1;
    } else if (spec.file.endsWith('jra-listed.csv')) {
      if (r.grade !== 'L') fail(ctx, `expected grade L in jra-listed, got ${r.grade}`);
      if (r.obstacle !== 'false') fail(ctx, 'expected obstacle=false in jra-listed');
      if (r.slug === 'capital-stakes') fail(ctx, 'capital-stakes must not be in jra-listed.csv');
      listedStatus[r.date_status!] = (listedStatus[r.date_status!] ?? 0) + 1;
    } else if (spec.file.endsWith('nar-dirt.csv')) {
      if (r.surface !== 'dirt') fail(ctx, `expected surface=dirt in nar-dirt, got ${r.surface}`);
      if (r.obstacle !== 'false') fail(ctx, 'expected obstacle=false in nar-dirt');
      narBreakdown[r.grade!] = (narBreakdown[r.grade!] ?? 0) + 1;
    }
  }
}

// Grade breakdown assertions
const assertEq = (label: string, actual: number | undefined, expected: number) => {
  if ((actual ?? 0) !== expected) {
    fail('counts', `${label}: expected ${expected}, got ${actual ?? 0}`);
  }
};
assertEq('jra-graded flat G1', gradedBreakdown.flat!.G1, 24);
assertEq('jra-graded flat G2', gradedBreakdown.flat!.G2, 38);
assertEq('jra-graded flat G3', gradedBreakdown.flat!.G3, 68);
assertEq('jra-graded flat L', gradedBreakdown.flat!.L, 1);
assertEq('jra-graded jump G1', gradedBreakdown.jump!.G1, 2);
assertEq('jra-graded jump G2', gradedBreakdown.jump!.G2, 3);
assertEq('jra-graded jump G3', gradedBreakdown.jump!.G3, 5);
assertEq('nar-dirt G1', narBreakdown.G1, 13);
assertEq('nar-dirt G2', narBreakdown.G2, 12);
assertEq('nar-dirt G3', narBreakdown.G3, 21);

// Anchor race assertions
const ANCHORS = [
  ['kentucky-derby', 'churchill-downs', '2027-05-01', 'confirmed'],
  ['tokyo-yushun', 'tokyo', '2027-05-30', 'confirmed'],
  ['belmont-stakes', 'belmont-park', '2027-06-05', 'confirmed'],
  ['arima-kinen', 'nakayama', '2027-12-26', 'confirmed'],
  ['capital-stakes', 'tokyo', '2027-11-29', 'confirmed'],
] as const;

for (const [slug, venue, date, status] of ANCHORS) {
  const r = allRaces.get(slug);
  if (!r) {
    fail('anchors', `missing anchor race "${slug}"`);
  } else if (r.venue_slug !== venue || r.on_date !== date || r.date_status !== status) {
    fail(
      'anchors',
      `${slug} mismatch: got (${r.venue_slug}, ${r.on_date}, ${r.date_status}), expected (${venue}, ${date}, ${status})`,
    );
  }
}

const cap = allRaces.get('capital-stakes');
if (cap && (cap.grade !== 'L' || cap.pending_grade !== 'G3')) {
  fail('anchors', `capital-stakes expected grade=L pending_grade=G3, got ${cap.grade}/${cap.pending_grade}`);
}
if (cap && weekdayUtc(cap.on_date!) !== 1) {
  fail('anchors', `capital-stakes expected Monday (1), got dow=${weekdayUtc(cap.on_date!)}`);
}

notes.push(
  'jra-listed.csv has 62 rows (plan wrote 61 assuming Capital Stakes was inside the 62, ' +
    'but listed.pdf has 62 Listed races PLUS Capital Stakes in a separate G3-application table, ' +
    'and 4 Listed-application races in another separate table). Keeping all 62 true Listed races.',
);

console.log('=== VALIDATION SUMMARY ===');
console.log(`Venues: ${venueRows.length} (JRA=${organiserCounts.JRA}, NAR=${organiserCounts.NAR}, US=${organiserCounts.US})`);
console.log(`jra-graded: ${countsByFile['data/seasons/2027/jra-graded.csv']} (flat=${JSON.stringify(gradedBreakdown.flat)}, jump=${JSON.stringify(gradedBreakdown.jump)})`);
console.log(`jra-listed: ${countsByFile['data/seasons/2027/jra-listed.csv']} (confirmed=${listedStatus.confirmed}, tentative=${listedStatus.tentative})`);
console.log(`nar-dirt:   ${countsByFile['data/seasons/2027/nar-dirt.csv']} (${JSON.stringify(narBreakdown)})`);
console.log(`us-graded:  ${countsByFile['data/seasons/2027/us-graded.csv']}`);
for (const n of notes) console.log(`[NOTE] ${n}`);

if (errors.length > 0) {
  console.error(`\nFAILED with ${errors.length} error(s):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log('\nPASS: 0 validation errors.');
