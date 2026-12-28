// Builds data/venue-events-us.csv deterministically from scripts/data/us-history/data/*.json
import fs from 'node:fs';
import path from 'node:path';
import { parseCsv, stringifyCsv } from '../us/lib/csv.mjs';

const VENUES_FILE = path.resolve('data/venues-us.csv');
const SHARDS_DIR = path.resolve('scripts/data/us-history/data');
const OUT_FILE = path.resolve('data/venue-events-us.csv');

const HEADERS = [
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

function main() {
  const venues = parseCsv(fs.readFileSync(VENUES_FILE, 'utf8')).records.filter(
    (v) => v.slug !== 'churchill-downs' && v.slug !== 'belmont-park',
  );
  const venueOrder = new Map(venues.map((v, idx) => [v.slug, idx]));

  if (!fs.existsSync(SHARDS_DIR)) {
    throw new Error(`Missing shards directory: ${SHARDS_DIR}`);
  }
  const shardFiles = fs
    .readdirSync(SHARDS_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort();
  if (shardFiles.length === 0) {
    throw new Error(`No shard JSON files found in ${SHARDS_DIR}`);
  }

  const rows = [];
  const unknownFounding = [];
  for (const file of shardFiles) {
    const raw = JSON.parse(fs.readFileSync(path.join(SHARDS_DIR, file), 'utf8'));
    const events = Array.isArray(raw) ? raw : (raw.events ?? []);
    if (!Array.isArray(raw) && Array.isArray(raw.unknown_founding)) {
      unknownFounding.push(...raw.unknown_founding);
    }
    for (const ev of events) {
      rows.push({
        venue_slug: String(ev.venue_slug ?? '').trim(),
        year: String(ev.year ?? '').trim(),
        on_date: String(ev.on_date ?? '').trim(),
        kind: String(ev.kind ?? '').trim(),
        title_en: String(ev.title_en ?? '').trim(),
        title_ja: String(ev.title_ja ?? '').trim(),
        title_vi: String(ev.title_vi ?? '').trim(),
        summary_en: String(ev.summary_en ?? '').trim(),
        summary_ja: String(ev.summary_ja ?? '').trim(),
        summary_vi: String(ev.summary_vi ?? '').trim(),
        body_en: String(ev.body_en ?? '').trim(),
        body_ja: String(ev.body_ja ?? '').trim(),
        body_vi: String(ev.body_vi ?? '').trim(),
        featured: String(ev.featured ?? '').trim(),
        horse_slugs: String(ev.horse_slugs ?? '').trim(),
        source_url: String(ev.source_url ?? '').trim(),
      });
    }
  }

  rows.sort((a, b) => {
    const oa = venueOrder.get(a.venue_slug) ?? 9999;
    const ob = venueOrder.get(b.venue_slug) ?? 9999;
    if (oa !== ob) return oa - ob;
    const ya = Number(a.year) || 0;
    const yb = Number(b.year) || 0;
    if (ya !== yb) return ya - yb;
    // Place founding before other events in the same year
    if ((a.kind === 'founding') !== (b.kind === 'founding')) {
      return a.kind === 'founding' ? -1 : 1;
    }
    if (a.on_date !== b.on_date) {
      if (!a.on_date) return -1;
      if (!b.on_date) return 1;
      return a.on_date.localeCompare(b.on_date);
    }
    return a.title_en.localeCompare(b.title_en);
  });

  const csvText = stringifyCsv(HEADERS, rows);
  fs.writeFileSync(OUT_FILE, csvText, 'utf8');
  console.log(`Built ${OUT_FILE} with ${rows.length} rows from ${shardFiles.length} shards.`);
  if (unknownFounding.length > 0) {
    console.log(`Documented unknown founding venues (${unknownFounding.length}): ${unknownFounding.map((u) => u.venue_slug).join(', ')}`);
  }
}

main();
