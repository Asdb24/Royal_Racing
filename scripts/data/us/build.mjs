import fs from 'node:fs';
import path from 'node:path';
import {
  stringifyCsv,
  slugify,
  distanceToMeters,
  sameIsoWeekday2027,
} from './lib/csv.mjs';

const DATA_IN = path.resolve('scripts/data/us/data');
const OUT_VENUES = path.resolve('data/venues-us.csv');
const OUT_GRADED = path.resolve('data/seasons/2027/us-graded.csv');
const OUT_LISTED = path.resolve('data/seasons/2027/us-listed.csv');

fs.mkdirSync(path.dirname(OUT_VENUES), { recursive: true });
fs.mkdirSync(path.dirname(OUT_GRADED), { recursive: true });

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

const VENUE_GROUPS = ['northeast', 'southeast', 'midwest', 'southwest', 'west'];
const RACE_GROUPS = ['ny', 'ca', 'ky', 'south', 'east-midwest'];

function readGroupArray(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  return Array.isArray(raw) ? raw : [];
}

// 1. Build venues-us.csv
const venueMap = new Map();
for (const g of VENUE_GROUPS) {
  const arr = readGroupArray(path.join(DATA_IN, `venues-${g}.json`));
  for (const v of arr) {
    if (!v || !v.slug) continue;
    if (venueMap.has(v.slug)) {
      console.warn(`Duplicate venue slug skipped: ${v.slug} (from ${g})`);
      continue;
    }
    venueMap.set(v.slug, {
      slug: v.slug.trim(),
      name_en: String(v.name_en).trim(),
      name_ja: '',
      country: 'US',
      region: String(v.region).trim(),
      timezone: String(v.timezone).trim(),
      lat: v.lat === null || v.lat === undefined || v.lat === '' ? '' : Number(v.lat).toFixed(5),
      lng: v.lng === null || v.lng === undefined || v.lng === '' ? '' : Number(v.lng).toFixed(5),
      surface: String(v.surface).trim(),
      direction: String(v.direction || 'left').trim(),
      discipline: String(v.discipline).trim(),
      organiser: 'US',
      status: String(v.status).trim(),
      circumference_m:
        v.circumference_m === null || v.circumference_m === undefined || v.circumference_m === ''
          ? ''
          : String(Math.round(Number(v.circumference_m))),
      source_url: String(v.source_url).trim(),
    });
  }
}

const venueRows = [...venueMap.values()].sort((a, b) =>
  a.region.localeCompare(b.region) || a.slug.localeCompare(b.slug)
);
fs.writeFileSync(OUT_VENUES, stringifyCsv(VENUE_HEADERS, venueRows), 'utf8');

// 2. Build us-graded.csv and us-listed.csv
const agsc = JSON.parse(fs.readFileSync(path.resolve('scripts/data/us/raw/agsc-2027.json'), 'utf8'));
const agscById = new Map(agsc.races.map((r) => [r.id, r]));

const allRaces = [];
const unresolved = [];
for (const g of RACE_GROUPS) {
  const arr = readGroupArray(path.join(DATA_IN, `races-${g}.json`));
  for (const r of arr) {
    if (!r) continue;
    if (r.unresolved) {
      unresolved.push({ group: g, ...r });
      continue;
    }
    const base = agscById.get(r.agsc_id ?? r.id);
    if (!base) {
      console.warn(`Race in ${g} has unknown agsc_id: ${r.agsc_id ?? r.id} (${r.name_en})`);
      continue;
    }
    let onDate = (r.on_date ?? '').trim();
    const dateStatus = (r.date_status ?? 'tentative').trim();
    if (!onDate && r.date_2026) {
      onDate = sameIsoWeekday2027(r.date_2026);
    }
    const distM = r.distance_m
      ? Math.round(Number(r.distance_m))
      : distanceToMeters(r.distance_raw);

    const nameEn = String(r.name_en).trim();
    const fixedSlug =
      base.raw_name.includes('KENTUCKY DERBY') ? 'kentucky-derby' :
      base.raw_name === 'BELMONT S.' ? 'belmont-stakes' :
      null;

    allRaces.push({
      agsc_id: base.id,
      raw_name: base.raw_name,
      grade: base.grade,
      restricted: base.restricted,
      slug_base: fixedSlug ?? (r.slug ? String(r.slug).trim() : slugify(nameEn)),
      name_en: nameEn,
      name_ja: '',
      venue_slug: String(r.venue_slug).trim(),
      on_date: onDate,
      date_status: dateStatus,
      pending_grade: '',
      surface: String(r.surface).trim(),
      distance_m: distM ? String(distM) : '',
      obstacle: 'false',
      start_local: r.start_local ? String(r.start_local).trim() : '',
      source_url: String(r.source_url).trim(),
    });
  }
}

// Disambiguate duplicate slugs across all 616 races by appending -<venue_slug>
const slugCounts = new Map();
for (const r of allRaces) {
  slugCounts.set(r.slug_base, (slugCounts.get(r.slug_base) || 0) + 1);
}
const usedSlugs = new Set();
for (const r of allRaces) {
  let slug = r.slug_base;
  if (slugCounts.get(r.slug_base) > 1 && slug !== 'kentucky-derby' && slug !== 'belmont-stakes') {
    slug = `${r.slug_base}-${r.venue_slug}`;
  }
  let n = 2;
  const baseSlug = slug;
  while (usedSlugs.has(slug)) {
    slug = `${baseSlug}-${n++}`;
  }
  usedSlugs.add(slug);
  r.slug = slug;
}

const byDate = (a, b) =>
  a.on_date.localeCompare(b.on_date) ||
  a.venue_slug.localeCompare(b.venue_slug) ||
  a.slug.localeCompare(b.slug);

const gradedRows = allRaces
  .filter((r) => r.grade === 'G1' || r.grade === 'G2' || r.grade === 'G3')
  .sort(byDate);
const listedRows = allRaces
  .filter((r) => r.grade === 'L')
  .sort(byDate);

fs.writeFileSync(OUT_GRADED, stringifyCsv(RACE_HEADERS, gradedRows), 'utf8');
fs.writeFileSync(OUT_LISTED, stringifyCsv(RACE_HEADERS, listedRows), 'utf8');

const countBy = (rows, fn) =>
  rows.reduce((acc, r) => {
    const k = fn(r);
    acc[k] = (acc[k] || 0) + 1;
    return acc;
  }, {});

console.log('Built data/venues-us.csv:', venueRows.length, 'venues');
console.log('  by discipline:', countBy(venueRows, (v) => v.discipline));
console.log('  by status:', countBy(venueRows, (v) => v.status));
console.log('Built data/seasons/2027/us-graded.csv:', gradedRows.length, '/ 408');
console.log('  by grade:', countBy(gradedRows, (r) => r.grade));
console.log('  by date_status:', countBy(gradedRows, (r) => r.date_status));
console.log('Built data/seasons/2027/us-listed.csv:', listedRows.length, '/ 208');
console.log('  by date_status:', countBy(listedRows, (r) => r.date_status));
if (unresolved.length > 0) {
  console.log('UNRESOLVED races:', unresolved.length);
  for (const u of unresolved) console.log(' ', u.group, u.agsc_id, u.raw_name ?? u.name_en, '-', u.reason);
}
const coveredIds = new Set(allRaces.map((r) => r.agsc_id));
const missingAgsc = agsc.races.filter((r) => !coveredIds.has(r.id));
if (missingAgsc.length > 0) {
  console.log('MISSING AGSC 2027 IDs:', missingAgsc.length);
  for (const m of missingAgsc.slice(0, 20)) console.log(' ', m.id, m.status, m.raw_name, m.track_code);
}
