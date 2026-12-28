import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseCsv } from './lib/csv.mjs';

const VENUES_PATH = path.resolve('data/venues-us.csv');
const GRADED_PATH = path.resolve('data/seasons/2027/us-graded.csv');
const LISTED_PATH = path.resolve('data/seasons/2027/us-listed.csv');
const AGSC_PATH = path.resolve('scripts/data/us/raw/agsc-2027.json');

const VENUE_HEADERS = [
  'slug', 'name_en', 'name_ja', 'country', 'region', 'timezone',
  'lat', 'lng', 'surface', 'direction', 'discipline', 'organiser',
  'status', 'circumference_m', 'source_url',
];
const RACE_HEADERS = [
  'slug', 'name_en', 'name_ja', 'venue_slug', 'on_date', 'date_status',
  'grade', 'pending_grade', 'surface', 'distance_m', 'obstacle',
  'start_local', 'source_url',
];
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const BLOCKED_DOMAIN_RE = /(?:^|\/\/|\.)(?:toba\.org|bloodhorse\.com|equibase\.com|paulickreport\.com|twinspires\.com|ftboa\.com|brisnet\.com|theracingbiz\.com)(?:\/|$)/i;

function loadCsvStrict(filePath, expectedHeaders) {
  const buf = fs.readFileSync(filePath);
  assert.ok(!(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf), `${filePath} must not have UTF-8 BOM`);
  const text = buf.toString('utf8');
  assert.ok(!text.includes('\r'), `${filePath} must use LF line endings only`);
  assert.ok(text.endsWith('\n'), `${filePath} must end with newline`);
  const { headers, records } = parseCsv(text);
  assert.deepEqual(headers, expectedHeaders, `${filePath} header mismatch`);
  return records;
}

function isValidTz(tz) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function isReal2027Date(s) {
  if (!/^2027-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

const venues = loadCsvStrict(VENUES_PATH, VENUE_HEADERS);
const graded = loadCsvStrict(GRADED_PATH, RACE_HEADERS);
const listed = loadCsvStrict(LISTED_PATH, RACE_HEADERS);
const venueMap = new Map(venues.map((v) => [v.slug, v]));

test('venues-us.csv contract & quality checks', () => {
  const seen = new Set();
  assert.ok(venues.length >= 80, `Expected >= 80 US venues, got ${venues.length}`);

  for (const v of venues) {
    assert.match(v.slug, SLUG_RE, `Bad venue slug: ${v.slug}`);
    assert.ok(!v.slug.includes('racecourse'), `Venue slug must not contain 'racecourse': ${v.slug}`);
    assert.ok(!seen.has(v.slug), `Duplicate venue slug: ${v.slug}`);
    seen.add(v.slug);

    assert.ok(v.name_en.length > 0, `Empty name_en for ${v.slug}`);
    assert.equal(v.country, 'US', `country must be US for ${v.slug}`);
    assert.ok(v.region.length > 0, `Empty region for ${v.slug}`);
    assert.ok(isValidTz(v.timezone), `Invalid IANA timezone ${v.timezone} for ${v.slug}`);
    assert.equal(v.organiser, 'US', `organiser must be US for ${v.slug}`);
    assert.ok(['dirt', 'turf', 'both'].includes(v.surface), `Bad surface ${v.surface} for ${v.slug}`);
    assert.ok(['left', 'right', 'straight'].includes(v.direction), `Bad direction ${v.direction} for ${v.slug}`);
    assert.ok(['gallop', 'harness', 'banei'].includes(v.discipline), `Bad discipline ${v.discipline} for ${v.slug}`);
    assert.ok(['active', 'seasonal', 'suspended', 'closed'].includes(v.status), `Bad status ${v.status} for ${v.slug}`);

    const lat = Number(v.lat);
    const lng = Number(v.lng);
    assert.ok(Number.isFinite(lat) && lat >= 18 && lat <= 72, `Bad lat ${v.lat} for ${v.slug}`);
    assert.ok(Number.isFinite(lng) && lng >= -180 && lng <= -65, `Bad lng ${v.lng} for ${v.slug}`);

    if (v.circumference_m !== '') {
      const c = Number(v.circumference_m);
      assert.ok(Number.isInteger(c) && c >= 400 && c <= 3500, `Bad circumference_m ${v.circumference_m} for ${v.slug}`);
    }
    assert.match(v.source_url, /^https?:\/\//, `Bad source_url for ${v.slug}: ${v.source_url}`);
    assert.ok(!BLOCKED_DOMAIN_RE.test(v.source_url), `Blocked domain in source_url for ${v.slug}: ${v.source_url}`);
  }

  // Required fixed slugs and critical timezone checks
  assert.ok(venueMap.has('churchill-downs'), 'Missing churchill-downs');
  assert.ok(venueMap.has('belmont-park'), 'Missing belmont-park');
  assert.equal(venueMap.get('churchill-downs').timezone, 'America/Kentucky/Louisville');
  assert.equal(venueMap.get('belmont-park').timezone, 'America/New_York');
  assert.equal(venueMap.get('belmont-park').status, 'active');

  for (const v of venues) {
    if (v.region === 'Arizona') assert.equal(v.timezone, 'America/Phoenix', `Arizona tz wrong for ${v.slug}`);
    if (v.region === 'Indiana') assert.equal(v.timezone, 'America/Indiana/Indianapolis', `Indiana tz check for ${v.slug}`);
  }
  if (venueMap.has('keeneland')) assert.equal(venueMap.get('keeneland').timezone, 'America/New_York');
  if (venueMap.has('turfway-park')) assert.equal(venueMap.get('turfway-park').timezone, 'America/New_York');
  if (venueMap.has('ellis-park')) assert.equal(venueMap.get('ellis-park').timezone, 'America/Chicago');
  if (venueMap.has('kentucky-downs')) assert.equal(venueMap.get('kentucky-downs').timezone, 'America/Chicago');
});

test('us-graded.csv & us-listed.csv contract & cross-references', () => {
  const seenSlugs = new Set();
  for (const [label, rows, allowedGrades] of [
    ['us-graded.csv', graded, new Set(['G1', 'G2', 'G3'])],
    ['us-listed.csv', listed, new Set(['L'])],
  ]) {
    for (const r of rows) {
      assert.match(r.slug, SLUG_RE, `${label} bad slug: ${r.slug}`);
      assert.ok(!seenSlugs.has(r.slug), `${label} duplicate slug: ${r.slug}`);
      seenSlugs.add(r.slug);

      assert.ok(r.name_en.length > 0, `${label} empty name_en: ${r.slug}`);
      assert.equal(r.name_ja, '', `${label} name_ja must be empty: ${r.slug}`);
      assert.ok(venueMap.has(r.venue_slug), `${label} unknown venue_slug ${r.venue_slug} for ${r.slug}`);
      const venue = venueMap.get(r.venue_slug);
      assert.notEqual(venue.status, 'closed', `${label} race ${r.slug} assigned to CLOSED venue ${r.venue_slug}`);

      assert.ok(isReal2027Date(r.on_date), `${label} bad on_date ${r.on_date} for ${r.slug}`);
      assert.ok(['confirmed', 'tentative'].includes(r.date_status), `${label} bad date_status for ${r.slug}`);
      assert.ok(allowedGrades.has(r.grade), `${label} bad grade ${r.grade} for ${r.slug}`);
      assert.equal(r.pending_grade, '', `${label} pending_grade must be empty: ${r.slug}`);
      assert.ok(['dirt', 'turf'].includes(r.surface), `${label} bad surface ${r.surface} for ${r.slug}`);

      const dist = Number(r.distance_m);
      assert.ok(Number.isInteger(dist) && dist >= 800 && dist <= 4500, `${label} bad distance_m ${r.distance_m} for ${r.slug}`);
      assert.equal(r.obstacle, 'false', `${label} obstacle must be false: ${r.slug}`);
      if (r.start_local !== '') {
        assert.match(r.start_local, /^\d{2}:\d{2}$/, `${label} bad start_local ${r.start_local} for ${r.slug}`);
      }
      assert.match(r.source_url, /^https?:\/\//, `${label} bad source_url for ${r.slug}: ${r.source_url}`);
      assert.ok(!BLOCKED_DOMAIN_RE.test(r.source_url), `${label} blocked domain in source_url for ${r.slug}: ${r.source_url}`);
    }
  }
});

test('featured 2027 Triple Crown facts match brief/contract', () => {
  const bySlug = new Map(graded.map((r) => [r.slug, r]));
  assert.ok(bySlug.has('kentucky-derby'), 'Missing kentucky-derby');
  assert.deepEqual(
    {
      venue_slug: bySlug.get('kentucky-derby').venue_slug,
      on_date: bySlug.get('kentucky-derby').on_date,
      date_status: bySlug.get('kentucky-derby').date_status,
      grade: bySlug.get('kentucky-derby').grade,
      surface: bySlug.get('kentucky-derby').surface,
      distance_m: bySlug.get('kentucky-derby').distance_m,
    },
    {
      venue_slug: 'churchill-downs',
      on_date: '2027-05-01',
      date_status: 'confirmed',
      grade: 'G1',
      surface: 'dirt',
      distance_m: '2012',
    }
  );
  assert.ok(bySlug.has('belmont-stakes'), 'Missing belmont-stakes');
  assert.deepEqual(
    {
      venue_slug: bySlug.get('belmont-stakes').venue_slug,
      on_date: bySlug.get('belmont-stakes').on_date,
      date_status: bySlug.get('belmont-stakes').date_status,
      grade: bySlug.get('belmont-stakes').grade,
      surface: bySlug.get('belmont-stakes').surface,
      distance_m: bySlug.get('belmont-stakes').distance_m,
    },
    {
      venue_slug: 'belmont-park',
      on_date: '2027-06-05',
      date_status: 'confirmed',
      grade: 'G1',
      surface: 'dirt',
      distance_m: '2414',
    }
  );
});

test('AGSC 2027 count reconciliation (408 graded, 208 listed)', () => {
  const agsc = JSON.parse(fs.readFileSync(AGSC_PATH, 'utf8'));
  const g1 = graded.filter((r) => r.grade === 'G1').length;
  const g2 = graded.filter((r) => r.grade === 'G2').length;
  const g3 = graded.filter((r) => r.grade === 'G3').length;
  assert.equal(g1, agsc.counts[1], `G1 count mismatch: got ${g1}, expected ${agsc.counts[1]}`);
  assert.equal(g2, agsc.counts[2], `G2 count mismatch: got ${g2}, expected ${agsc.counts[2]}`);
  assert.equal(g3, agsc.counts[3], `G3 count mismatch: got ${g3}, expected ${agsc.counts[3]}`);
  assert.equal(graded.length, 408, `Graded total mismatch: got ${graded.length}, expected 408`);
  assert.equal(listed.length, 208, `Listed total mismatch: got ${listed.length}, expected 208`);
});

test('spot-check key 2027 AGSC changes from ABR 73670', () => {
  const gBySlug = new Map(graded.map((r) => [r.slug, r]));
  const lBySlug = new Map(listed.map((r) => [r.slug, r]));
  const allNames = new Set([...graded, ...listed].map((r) => r.name_en.toLowerCase()));

  // Upgraded to G2
  for (const s of ['true-north-stakes', 'modesty-stakes', 'perryville-stakes', 'tampa-bay-derby', 'jeff-ruby-steaks']) {
    assert.equal(gBySlug.get(s)?.grade, 'G2', `Expected ${s} to be G2`);
  }
  // Downgraded from G2 to G3
  for (const s of ['belmont-gold-cup-stakes', 'carter-stakes', 'wonder-again-stakes', 'charles-town-oaks', 'secretariat-stakes', 'del-mar-derby', 'beaumont-stakes', 'gallant-bob-stakes', 'buena-vista-stakes', 'san-pasqual-stakes', 'san-vicente-stakes', 'bowling-green-stakes']) {
    assert.equal(gBySlug.get(s)?.grade, 'G3', `Expected ${s} to be G3`);
  }
  // Upgraded to G3
  for (const s of ['thoroughbred-aftercare-alliance-stakes', 'opening-verse-stakes', 'gun-runner-stakes-kentucky-downs', 'matron-stakes-oaklawn-park', 'harvey-pack-stakes']) {
    assert.equal(gBySlug.get(s)?.grade, 'G3', `Expected ${s} to be G3`);
  }
  // Downgraded from G3 to L
  for (const s of ['bold-ruler-stakes', 'delaware-oaks', 'maryland-sprint-stakes', 'wilshire-stakes', 'tampa-bay-stakes']) {
    assert.equal(lBySlug.get(s)?.grade, 'L', `Expected ${s} to be L`);
  }
  // Downgraded to NLBT / ineligible must NOT appear.
  // Note: 'los alamitos derby' appears in the official TDN/TOBA 2027 PDF (count=208) despite ABR 73670 prose listing it as NLBT; documented in reports/us-data.md.
  for (const absent of ['ellis park derby', 'smile sprint stakes', 'cougar ii stakes', 'californian stakes', 'kona gold stakes', 'fall highweight stakes', 'gravesend stakes', 'p. g. johnson stakes', 'duncan f. kenner stakes', 'pago hop stakes']) {
    assert.ok(!allNames.has(absent), `Expected ineligible/NLBT race to be absent: ${absent}`);
  }
});
