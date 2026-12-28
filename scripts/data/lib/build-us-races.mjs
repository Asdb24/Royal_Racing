// Builder for data/seasons/2027/us-graded.csv (408) & us-listed.csv (208).

import fs from 'node:fs';
import path from 'node:path';
import { distanceToMeters, toSlug } from './csv.mjs';
import { diffDays, projectTentativeDate } from './tentative-date.mjs';
import { RACE_HEADERS, writeCsv } from './build-shared.mjs';

const RACE_GROUPS = ['ny', 'ca', 'ky', 'south', 'east-midwest'];

function getFullYearWindows(meetsData, venueSlug) {
  const t = meetsData.tracks[venueSlug];
  if (!t || !t.full_year) return null;
  return t.meets.map((m) => ({
    start: m.start,
    end: m.end,
    weekdays: m.weekdays.map((w) => (w === 7 ? 0 : w)),
  }));
}

function buildUsRaceCandidate(r, g, agscById, jaData, meetsData, outliers) {
  const base = agscById.get(r.agsc_id ?? r.id);
  if (!base) throw new Error(`Unknown agsc_id ${r.agsc_id ?? r.id} in ${g}`);

  const dateStatus = String(r.date_status ?? 'tentative').trim();
  let onDate = String(r.on_date ?? '').trim();
  if (dateStatus === 'tentative') {
    if (!r.date_2026) throw new Error(`Tentative race missing date_2026: ${r.name_en} (#${base.id})`);
    onDate = projectTentativeDate(r.date_2026, {
      country: 'US',
      meetWindows: getFullYearWindows(meetsData, String(r.venue_slug).trim()),
    });
    const baseYear = Number(r.date_2026.slice(0, 4));
    const dev = diffDays(r.date_2026, onDate) - (2027 - baseYear) * 364;
    if (Math.abs(dev) > 7) {
      outliers.push({ id: base.id, name: r.name_en, venue: r.venue_slug, base: r.date_2026, onDate, dev });
    }
  }

  const distM = r.distance_m ? Math.round(Number(r.distance_m)) : distanceToMeters(r.distance_raw);
  const nameEn = String(r.name_en).trim();
  const jaRec = jaData.races[String(base.id)];
  const nameJa = jaRec && jaRec.verified && jaRec.name_ja ? jaRec.name_ja : '';
  const fixedSlug = base.raw_name.includes('KENTUCKY DERBY')
    ? 'kentucky-derby'
    : base.raw_name === 'BELMONT S.'
      ? 'belmont-stakes'
      : null;

  return {
    agsc_id: base.id,
    grade: base.grade,
    slug_base: fixedSlug ?? (r.slug ? String(r.slug).trim() : toSlug(nameEn)),
    name_en: nameEn,
    name_ja: nameJa,
    venue_slug: String(r.venue_slug).trim(),
    on_date: onDate,
    date_status: dateStatus,
    pending_grade: '',
    surface: String(r.surface).trim(),
    distance_m: distM ? String(distM) : '',
    obstacle: 'false',
    start_local: r.start_local ? String(r.start_local).trim() : '',
    source_url: String(r.source_url).trim(),
  };
}

export function loadUsRaceCandidates() {
  const agsc = JSON.parse(fs.readFileSync(path.resolve('scripts/data/raw/us/agsc-2027.json'), 'utf8'));
  const agscById = new Map(agsc.races.map((r) => [r.id, r]));
  const jaData = JSON.parse(fs.readFileSync(path.resolve('scripts/data/raw/us/us-ja-names.json'), 'utf8'));
  const meetsData = JSON.parse(fs.readFileSync(path.resolve('scripts/data/raw/us/us-meets-2027.json'), 'utf8'));

  const allRaces = [];
  const outliers = [];

  for (const g of RACE_GROUPS) {
    const arr = JSON.parse(fs.readFileSync(path.resolve(`scripts/data/us/data/races-${g}.json`), 'utf8'));
    for (const r of arr) {
      if (!r || r.unresolved) continue;
      allRaces.push(buildUsRaceCandidate(r, g, agscById, jaData, meetsData, outliers));
    }
  }

  return { allRaces, outliers };
}

export function assignUsRaceSlugs(allRaces, reservedJpSlugs) {
  const slugCounts = new Map();
  for (const r of allRaces) {
    slugCounts.set(r.slug_base, (slugCounts.get(r.slug_base) || 0) + 1);
  }
  const usedSlugs = new Set(reservedJpSlugs);

  for (const r of allRaces) {
    let slug = r.slug_base;
    if (
      (slugCounts.get(r.slug_base) > 1 || reservedJpSlugs.has(r.slug_base)) &&
      slug !== 'kentucky-derby' &&
      slug !== 'belmont-stakes'
    ) {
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
}

export function buildUsRaces(reservedJpSlugs) {
  const { allRaces, outliers } = loadUsRaceCandidates();
  assignUsRaceSlugs(allRaces, reservedJpSlugs);

  const byDate = (a, b) =>
    a.on_date.localeCompare(b.on_date) ||
    a.venue_slug.localeCompare(b.venue_slug) ||
    a.slug.localeCompare(b.slug);

  const graded = allRaces.filter((r) => r.grade === 'G1' || r.grade === 'G2' || r.grade === 'G3').sort(byDate);
  const listed = allRaces.filter((r) => r.grade === 'L').sort(byDate);

  writeCsv('data/seasons/2027/us-graded.csv', RACE_HEADERS, graded);
  writeCsv('data/seasons/2027/us-listed.csv', RACE_HEADERS, listed);
  return { graded, listed, outliers };
}
