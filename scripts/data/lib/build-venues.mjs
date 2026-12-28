// Builder for unified data/venues.csv (10 JRA + 15 NAR + 131 US = 156).

import fs from 'node:fs';
import path from 'node:path';
import { VENUE_HEADERS, writeCsv } from './build-shared.mjs';

const US_GROUPS = ['northeast', 'southeast', 'midwest', 'southwest', 'west'];

function normalizeUsVenue(v) {
  let lat = v.lat === null || v.lat === undefined || v.lat === '' ? '' : Number(v.lat).toFixed(5);
  let lng = v.lng === null || v.lng === undefined || v.lng === '' ? '' : Number(v.lng).toFixed(5);
  let nameJa = String(v.name_ja ?? '').trim();

  // Canonical Wikidata P625 coords for Churchill Downs and Belmont Park.
  if (v.slug === 'churchill-downs') {
    lat = '38.20294';
    lng = '-85.77003';
    nameJa = 'チャーチルダウンズ競馬場';
  } else if (v.slug === 'belmont-park') {
    lat = '40.71500';
    lng = '-73.72278';
    nameJa = 'ベルモントパーク競馬場';
  }

  return {
    slug: v.slug.trim(),
    name_en: String(v.name_en).trim(),
    name_ja: nameJa,
    country: 'US',
    region: String(v.region).trim(),
    timezone: String(v.timezone).trim(),
    lat,
    lng,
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
  };
}

export function buildVenues() {
  const jpVenues = JSON.parse(fs.readFileSync(path.resolve('scripts/data/raw/jp/venues-jp.json'), 'utf8'));
  const usVenues = [];
  const seen = new Set(jpVenues.map((v) => v.slug));

  for (const g of US_GROUPS) {
    const arr = JSON.parse(fs.readFileSync(path.resolve(`scripts/data/us/data/venues-${g}.json`), 'utf8'));
    for (const v of arr) {
      if (!v || !v.slug) continue;
      if (seen.has(v.slug)) throw new Error(`Duplicate venue slug across inputs: ${v.slug}`);
      seen.add(v.slug);
      usVenues.push(normalizeUsVenue(v));
    }
  }

  usVenues.sort((a, b) => a.region.localeCompare(b.region) || a.slug.localeCompare(b.slug));
  const allVenues = [...jpVenues, ...usVenues];
  writeCsv('data/venues.csv', VENUE_HEADERS, allVenues);
  return allVenues;
}
