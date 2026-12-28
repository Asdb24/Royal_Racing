import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseCsv, toSlug } from './lib/csv.mjs';
import { diffDays } from './lib/tentative-date.mjs';
import { LISTED_NAME_EN } from './lib/jp-mappings.mjs';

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
const VENUE_SURFACE_RE = /^(?:dirt(?:;turf)?(?:;synthetic)?|turf(?:;synthetic)?|synthetic)$/;
const RACE_SURFACE_SET = new Set(['dirt', 'turf', 'synthetic', 'jump']);
const BLOCKED_OR_DEAD_URL_RE =
  /(?:^|\/\/|\.)(?:toba\.org|bloodhorse\.com|equibase\.com|paulickreport\.com|twinspires\.com|ftboa\.com|brisnet\.com|theracingbiz\.com)(?:\/|$)|oaklawn\.com\/racing\/stakes-schedule\/?|breederscup\.com\/2027\/?$/i;

// Explicit documented exceptions where a tentative race differs from baseDate + (2027 - baseYear)*364 by > 7 days.
const TENTATIVE_DATE_EXCEPTIONS = {
  'miss-preakness-stakes': {
    reason: 'Preakness Weekend 2027 is Sat-Sun May 22-23 only (no Friday card); Black-Eyed Susan Day moved from Fri 2026-05-15 to Sat 2027-05-22 (+8d vs +364).',
  },
  'pimlico-special-stakes': {
    reason: 'Preakness Weekend 2027 is Sat-Sun May 22-23 only (no Friday card); Black-Eyed Susan Day moved from Fri 2026-05-15 to Sat 2027-05-22 (+8d vs +364).',
  },
  'hilltop-stakes': {
    reason: 'Preakness Weekend 2027 is Sat-Sun May 22-23 only (no Friday card); Black-Eyed Susan Day moved from Fri 2026-05-15 to Sat 2027-05-22 (+8d vs +364).',
  },
  'allaire-dupont-distaff-stakes': {
    reason: 'Preakness Weekend 2027 is Sat-Sun May 22-23 only (no Friday card); Black-Eyed Susan Day moved from Fri 2026-05-15 to Sat 2027-05-22 (+8d vs +364).',
  },
  'sanford-stakes': {
    reason: 'NYRA Saratoga 2027 summer meet opens Fri 2027-07-09 (no July 4th Festival at Saratoga); snapped from 2027-07-04 to nearest meet Sunday 2027-07-11 (+8d vs +364 from 2026-07-04).',
  },
};

function loadStrictCsv(relPath, expectedHeaders) {
  const fullPath = path.resolve(relPath);
  const buf = fs.readFileSync(fullPath);
  const text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  assert.ok(text.endsWith('\n'), `${relPath} must end with trailing LF`);
  const parsed = parseCsv(text, { rejectBom: true, rejectCrlf: true });
  assert.deepEqual(parsed.headers, expectedHeaders, `${relPath} header mismatch`);
  return parsed.rows;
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
  const m = /^2027-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const mo = Number(m[1]);
  const d = Number(m[2]);
  const dt = new Date(Date.UTC(2027, mo - 1, d));
  return dt.getUTCFullYear() === 2027 && dt.getUTCMonth() + 1 === mo && dt.getUTCDate() === d;
}

const SEASON_SPECS = [
  { file: 'data/seasons/2027/jra-graded.csv', organiser: 'JRA', count: 141 },
  { file: 'data/seasons/2027/jra-listed.csv', organiser: 'JRA', count: 62 },
  { file: 'data/seasons/2027/nar-dirt.csv', organiser: 'NAR', count: 47 },
  { file: 'data/seasons/2027/us-graded.csv', organiser: 'US', count: 408 },
  { file: 'data/seasons/2027/us-listed.csv', organiser: 'US', count: 208 },
];

const venues = loadStrictCsv('data/venues.csv', VENUE_HEADERS);
const venueMap = new Map(venues.map((v) => [v.slug, v]));
const seasonRows = new Map(SEASON_SPECS.map((s) => [s.file, loadStrictCsv(s.file, RACE_HEADERS)]));
const allRaces = new Map();
for (const rows of seasonRows.values()) {
  for (const r of rows) allRaces.set(r.slug, r);
}

function countBy(arr, fn) {
  const acc = {};
  for (const item of arr) {
    const key = fn(item);
    acc[key] = (acc[key] || 0) + 1;
  }
  return acc;
}

function assertValidVenue(v, seen, orgCounts) {
  assert.match(v.slug, SLUG_RE, `Invalid venue slug: ${v.slug}`);
  assert.ok(!v.slug.includes('racecourse'), `Slug must not contain 'racecourse': ${v.slug}`);
  assert.ok(!seen.has(v.slug), `Duplicate venue slug: ${v.slug}`);
  seen.add(v.slug);

  assert.ok(v.name_en.length > 0, `Empty name_en: ${v.slug}`);
  assert.ok(['JP', 'US'].includes(v.country), `Bad country: ${v.slug}`);
  assert.ok(v.region.length > 0, `Empty region: ${v.slug}`);
  assert.ok(isValidTz(v.timezone), `Invalid timezone ${v.timezone} for ${v.slug}`);
  assert.ok(['JRA', 'NAR', 'US'].includes(v.organiser), `Bad organiser: ${v.slug}`);
  orgCounts[v.organiser]++;

  assert.notEqual(v.surface, 'both', `Legacy 'both' surface forbidden: ${v.slug}`);
  assert.match(v.surface, VENUE_SURFACE_RE, `Invalid canonical surface '${v.surface}' for ${v.slug}`);
  assert.ok(['left', 'right', 'straight'].includes(v.direction), `Bad direction: ${v.slug}`);
  const discParts = v.discipline.split(';');
  assert.ok(
    discParts.length > 0 &&
      discParts.every((d) => ['gallop', 'harness', 'banei'].includes(d)) &&
      new Set(discParts).size === discParts.length,
    `Bad discipline '${v.discipline}': ${v.slug}`,
  );
  assert.ok(['active', 'seasonal', 'suspended', 'closed'].includes(v.status), `Bad status: ${v.slug}`);

  const lat = Number(v.lat);
  const lng = Number(v.lng);
  assert.ok(Number.isFinite(lat) && Number.isFinite(lng), `Invalid coords for ${v.slug}`);
  if (v.circumference_m !== '') {
    const c = Number(v.circumference_m);
    assert.ok(Number.isInteger(c) && c > 0, `Bad circumference_m for ${v.slug}`);
  }
  assert.match(v.source_url, /^https?:\/\/\S+$/, `Bad source_url for ${v.slug}`);
  assert.ok(!BLOCKED_OR_DEAD_URL_RE.test(v.source_url), `Blocked/dead URL for ${v.slug}: ${v.source_url}`);
}

function assertValidRaceRow(r, spec, globalSlugs) {
  assert.match(r.slug, SLUG_RE, `${spec.file} bad slug: ${r.slug}`);
  assert.ok(!globalSlugs.has(r.slug), `Duplicate race slug ${r.slug} in ${spec.file} and ${globalSlugs.get(r.slug)}`);
  globalSlugs.set(r.slug, spec.file);

  assert.ok(r.name_en.length > 0, `${spec.file} empty name_en: ${r.slug}`);
  assert.ok(isReal2027Date(r.on_date), `${spec.file} bad date ${r.on_date}: ${r.slug}`);
  assert.ok(['confirmed', 'tentative'].includes(r.date_status), `${spec.file} bad date_status: ${r.slug}`);
  const allowedGrades =
    spec.file.endsWith('nar-dirt.csv') && r.slug === 'oguri-cap-kinen'
      ? ['']
      : ['G1', 'G2', 'G3', 'L'];
  assert.ok(allowedGrades.includes(r.grade), `${spec.file} bad grade: ${r.slug}`);
  assert.ok(['', 'G1', 'G2', 'G3'].includes(r.pending_grade), `${spec.file} bad pending_grade: ${r.slug}`);
  assert.ok(RACE_SURFACE_SET.has(r.surface), `${spec.file} bad surface ${r.surface}: ${r.slug}`);
  assert.ok(['true', 'false'].includes(r.obstacle), `${spec.file} bad obstacle: ${r.slug}`);
  assert.equal(r.obstacle === 'true', r.surface === 'jump', `${spec.file} obstacle/surface mismatch: ${r.slug}`);

  const dist = Number(r.distance_m);
  assert.ok(Number.isInteger(dist) && dist >= 800 && dist <= 5000, `${spec.file} bad distance_m: ${r.slug}`);
  if (r.start_local !== '') {
    assert.match(r.start_local, /^(?:[01]\d|2[0-3]):[0-5]\d$/, `${spec.file} bad start_local: ${r.slug}`);
  }
  assert.match(r.source_url, /^https?:\/\/\S+$/, `${spec.file} bad source_url: ${r.slug}`);
  assert.ok(!BLOCKED_OR_DEAD_URL_RE.test(r.source_url), `${spec.file} blocked/dead URL for ${r.slug}: ${r.source_url}`);

  const venue = venueMap.get(r.venue_slug);
  assert.ok(venue, `${spec.file} unknown venue_slug ${r.venue_slug} for ${r.slug}`);
  assert.equal(venue.organiser, spec.organiser, `${spec.file} organiser mismatch for ${r.slug}`);
  assert.notEqual(venue.status, 'closed', `${spec.file} race ${r.slug} on CLOSED venue ${r.venue_slug}`);
  assert.notEqual(venue.status, 'suspended', `${spec.file} race ${r.slug} on SUSPENDED venue ${r.venue_slug}`);
  assert.ok(
    venue.discipline.split(';').includes('gallop'),
    `${spec.file} race ${r.slug} on non-gallop (${venue.discipline}) venue ${r.venue_slug}`,
  );

  if (r.surface !== 'jump') {
    const venueSurfaces = venue.surface.split(';');
    assert.ok(
      venueSurfaces.includes(r.surface),
      `${spec.file} race ${r.slug} surface '${r.surface}' missing from venue ${r.venue_slug} surfaces '${venue.surface}'`,
    );
  }
  if (spec.organiser === 'US') {
    assert.notEqual(r.on_date, '2027-12-25', `US race ${r.slug} must not fall on Christmas Day 2027-12-25`);
  }
}

function loadJraTentativeBaseDates() {
  const jraBaseDates = new Map();
  const lines = fs.readFileSync(path.resolve('scripts/data/raw/jp/jra-listed-2027.txt'), 'utf8').split(/\r?\n/);
  let ageGroup = '2yo';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.includes('リステッド格付申請中') || line.includes('ＧⅢ昇格申請中')) break;
    if (/^２\s+/.test(line.trim())) ageGroup = '2yo';
    else if (/^ジュニアカップ/.test(line.trim())) ageGroup = '3yo';
    else if (/^淀短距離ステークス/.test(line.trim())) ageGroup = '3up';
    const m = /^(.+?)\s+(札幌|函館|福島|新潟|東京|中山|中京|京都|阪神|小倉)\s+(\d{1,2})月(\d{1,2})日\s+\d+節\s+([\d,]+)\s+(芝|ダ)/.exec(line.trim());
    if (!m) continue;
    let nameField = m[1].trim().replace(/^(?:２|３|歳|（４）|以|上)\s+/, '').trim();
    if (nameField === '' || nameField === '（４）') {
      let nextIdx = i + 1;
      while (nextIdx < lines.length && lines[nextIdx].trim() === '') nextIdx++;
      nameField = /^(?:歳\s+)?(\S+)$/.exec((lines[nextIdx] ?? '').trim())[1];
    }
    if (ageGroup === '2yo' || Number(m[3]) >= 6) {
      const slug = toSlug(LISTED_NAME_EN[nameField]);
      jraBaseDates.set(slug, `2026-${String(Number(m[3])).padStart(2, '0')}-${String(Number(m[4])).padStart(2, '0')}`);
    }
  }
  return jraBaseDates;
}

function loadUsTentativeBaseDates() {
  const agsc = JSON.parse(fs.readFileSync(path.resolve('scripts/data/raw/us/agsc-2027.json'), 'utf8'));
  const agscById = new Map(agsc.races.map((x) => [x.id, x]));
  const rawUs = [];
  for (const g of ['ny', 'ca', 'ky', 'south', 'east-midwest']) {
    for (const r of JSON.parse(fs.readFileSync(path.resolve(`scripts/data/us/data/races-${g}.json`), 'utf8'))) {
      rawUs.push(r);
    }
  }
  const baseSlugs = rawUs.map((r) => {
    const b = agscById.get(r.agsc_id);
    if (b.raw_name.includes('KENTUCKY DERBY')) return 'kentucky-derby';
    if (b.raw_name === 'BELMONT S.') return 'belmont-stakes';
    return r.slug ? r.slug.trim() : toSlug(r.name_en);
  });
  const reservedJpSlugs = new Set([
    ...seasonRows.get('data/seasons/2027/jra-graded.csv'),
    ...seasonRows.get('data/seasons/2027/jra-listed.csv'),
    ...seasonRows.get('data/seasons/2027/nar-dirt.csv'),
  ].map((r) => r.slug));
  const slugCounts = countBy(baseSlugs, (s) => s);
  const used = new Set(reservedJpSlugs);
  const usBaseById = new Map();
  for (let i = 0; i < rawUs.length; i++) {
    const r = rawUs[i];
    let slug = baseSlugs[i];
    if ((slugCounts[slug] > 1 || reservedJpSlugs.has(slug)) && slug !== 'kentucky-derby' && slug !== 'belmont-stakes') {
      slug = `${slug}-${r.venue_slug}`;
    }
    const orig = slug;
    let n = 2;
    while (used.has(slug)) slug = `${orig}-${n++}`;
    used.add(slug);
    usBaseById.set(slug, r.date_2026);
  }
  return usBaseById;
}

test('legacy duplicate CSV files are removed', () => {
  assert.equal(fs.existsSync(path.resolve('data/venues-us.csv')), false, 'data/venues-us.csv must be deleted');
  assert.equal(fs.existsSync(path.resolve('data/seasons/2027/us-featured.csv')), false, 'us-featured.csv must be deleted');
});

test('data/venues.csv contract, counts, canonical surfaces, and uniqueness', () => {
  assert.equal(venues.length, 156, `Expected 156 venues, got ${venues.length}`);
  const seen = new Set();
  const orgCounts = { JRA: 0, NAR: 0, US: 0 };

  for (const v of venues) {
    assertValidVenue(v, seen, orgCounts);
  }

  assert.deepEqual(orgCounts, { JRA: 10, NAR: 15, US: 131 });
  assert.equal(venueMap.get('churchill-downs').name_ja, 'チャーチルダウンズ競馬場');
  assert.equal(venueMap.get('belmont-park').name_ja, 'ベルモントパーク競馬場');
  assert.equal(venueMap.get('belmont-park').surface, 'dirt;turf;synthetic');
  assert.equal(venueMap.get('gulfstream-park').surface, 'dirt;turf;synthetic');
  assert.equal(venueMap.get('turfway-park').surface, 'synthetic');
  assert.equal(venueMap.get('presque-isle-downs').surface, 'synthetic');
  assert.equal(venueMap.get('del-mar').name_ja, 'デルマー競馬場');
});

test('all 5 season CSVs match counts, foreign keys, surfaces, and active gallop venues', () => {
  const globalSlugs = new Map();

  for (const spec of SEASON_SPECS) {
    const rows = seasonRows.get(spec.file);
    assert.equal(rows.length, spec.count, `${spec.file} expected ${spec.count}, got ${rows.length}`);
    for (const r of rows) {
      assertValidRaceRow(r, spec, globalSlugs);
    }
  }
});

test('grade breakdowns, AGSC 2027 reconciliation, and ABR 73670 spot-checks', () => {
  const jraG = seasonRows.get('data/seasons/2027/jra-graded.csv');
  assert.deepEqual(countBy(jraG.filter((r) => r.obstacle === 'false'), (r) => r.grade), { G1: 24, G2: 38, G3: 68, L: 1 });
  assert.deepEqual(countBy(jraG.filter((r) => r.obstacle === 'true'), (r) => r.grade), { G1: 2, G2: 3, G3: 5 });

  const jraL = seasonRows.get('data/seasons/2027/jra-listed.csv');
  assert.ok(jraL.every((r) => r.grade === 'L' && r.obstacle === 'false'));
  assert.ok(!jraL.some((r) => r.slug === 'capital-stakes'));

  const nar = seasonRows.get('data/seasons/2027/nar-dirt.csv');
  assert.deepEqual(countBy(nar, (r) => r.grade), { G1: 13, G2: 12, G3: 21, '': 1 });
  assert.ok(nar.every((r) => r.surface === 'dirt' && r.obstacle === 'false'));

  const usG = seasonRows.get('data/seasons/2027/us-graded.csv');
  const usL = seasonRows.get('data/seasons/2027/us-listed.csv');
  const agsc = JSON.parse(fs.readFileSync(path.resolve('scripts/data/raw/us/agsc-2027.json'), 'utf8'));
  assert.equal(usG.filter((r) => r.grade === 'G1').length, agsc.counts[1]);
  assert.equal(usG.filter((r) => r.grade === 'G2').length, agsc.counts[2]);
  assert.equal(usG.filter((r) => r.grade === 'G3').length, agsc.counts[3]);
  assert.ok(usL.every((r) => r.grade === 'L'));

  for (const s of ['true-north-stakes', 'modesty-stakes', 'perryville-stakes', 'tampa-bay-derby', 'jeff-ruby-steaks']) {
    assert.equal(allRaces.get(s)?.grade, 'G2', `Expected ${s} to be G2`);
  }
  for (const s of ['bold-ruler-stakes', 'delaware-oaks', 'maryland-sprint-stakes', 'wilshire-stakes', 'tampa-bay-stakes']) {
    assert.equal(allRaces.get(s)?.grade, 'L', `Expected ${s} to be L`);
  }
});

test('anchor races and JP 2027 JRA official calendar match', () => {
  const jraCal = JSON.parse(fs.readFileSync(path.resolve('scripts/data/raw/jp/jra-calendar-2027.json'), 'utf8'));
  for (const file of ['data/seasons/2027/jra-graded.csv', 'data/seasons/2027/jra-listed.csv']) {
    for (const r of seasonRows.get(file)) {
      const venueDates = jraCal.venues[r.venue_slug];
      assert.ok(Array.isArray(venueDates), `Missing JRA calendar for ${r.venue_slug}`);
      assert.ok(venueDates.includes(r.on_date), `${file} ${r.slug} date ${r.on_date} is NOT a 2027 racing day at ${r.venue_slug}`);
    }
  }

  const kd = allRaces.get('kentucky-derby');
  assert.equal(kd.venue_slug, 'churchill-downs');
  assert.equal(kd.on_date, '2027-05-01');
  assert.equal(kd.date_status, 'confirmed');
  assert.equal(kd.start_local, '18:57');
  assert.equal(kd.name_ja, 'ケンタッキーダービー');

  const bs = allRaces.get('belmont-stakes');
  assert.equal(bs.venue_slug, 'belmont-park');
  assert.equal(bs.on_date, '2027-06-05');
  assert.equal(bs.date_status, 'confirmed');
  assert.equal(bs.name_ja, 'ベルモントステークス');

  const pk = allRaces.get('preakness-stakes');
  assert.equal(pk.venue_slug, 'pimlico');
  assert.equal(pk.on_date, '2027-05-23');
  assert.equal(pk.date_status, 'confirmed');

  assert.equal(allRaces.get('october-stakes').on_date, '2027-10-11');
  assert.equal(allRaces.get('october-stakes').date_status, 'tentative');
  assert.equal(allRaces.get('onuma-stakes').on_date, '2027-06-27');
  assert.equal(allRaces.get('sapporo-nikkei-sho').on_date, '2027-07-18');
  assert.equal(allRaces.get('tokyo-yushun').on_date, '2027-05-30');
  assert.equal(allRaces.get('arima-kinen').on_date, '2027-12-26');
  assert.equal(allRaces.get('capital-stakes').on_date, '2027-11-29');
  assert.equal(allRaces.get('capital-stakes').pending_grade, 'G3');
  for (const s of ['negishi-stakes', 'ocean-stakes', 'keeneland-cup', 'miyako-stakes', 'musashino-stakes']) {
    assert.equal(allRaces.get(s).grade, 'G3', `Expected ${s} grade G3`);
    assert.equal(allRaces.get(s).pending_grade, 'G2', `Expected ${s} pending_grade G2 (nittei.pdf ※１)`);
  }
  assert.equal(allRaces.get('gamely-stakes').on_date, '2027-03-06');
  assert.equal(allRaces.get('monrovia-stakes').on_date, '2027-04-17');
});

test('tentative date regression: all tentative races within (2027 - baseYear)*364 ± 7 days unless documented', () => {
  const seenExceptions = new Set();
  const jraBaseDates = loadJraTentativeBaseDates();

  for (const r of seasonRows.get('data/seasons/2027/jra-listed.csv').filter((x) => x.date_status === 'tentative')) {
    const base = jraBaseDates.get(r.slug);
    assert.ok(base, `Missing base date for tentative JRA race ${r.slug}`);
    const dev = Math.abs(diffDays(base, r.on_date) - 364);
    if (dev > 7) {
      const exc = TENTATIVE_DATE_EXCEPTIONS[r.slug];
      assert.ok(exc && exc.reason.length > 10, `JRA tentative ${r.slug} deviates ${dev}d from +364 without exception`);
      seenExceptions.add(r.slug);
    }
  }

  const usBaseById = loadUsTentativeBaseDates();
  for (const file of ['data/seasons/2027/us-graded.csv', 'data/seasons/2027/us-listed.csv']) {
    for (const r of seasonRows.get(file).filter((x) => x.date_status === 'tentative')) {
      const base = usBaseById.get(r.slug);
      assert.ok(base, `Missing base date for tentative US race ${r.slug}`);
      const baseYear = Number(base.slice(0, 4));
      const nominal = (2027 - baseYear) * 364;
      const dev = Math.abs(diffDays(base, r.on_date) - nominal);
      if (dev > 7) {
        const exc = TENTATIVE_DATE_EXCEPTIONS[r.slug];
        assert.ok(exc && exc.reason.length > 10, `US tentative ${r.slug} (base ${base} -> ${r.on_date}) deviates ${dev}d from +${nominal} without exception`);
        seenExceptions.add(r.slug);
      }
    }
  }

  for (const key of Object.keys(TENTATIVE_DATE_EXCEPTIONS)) {
    assert.ok(seenExceptions.has(key), `Stale exception entry in TENTATIVE_DATE_EXCEPTIONS: ${key}`);
  }
});
