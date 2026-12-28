import fs from 'node:fs';
import path from 'node:path';
import { rateLimitedFetch } from './lib/csv.mjs';

const RAW_DIR = path.resolve('scripts/data/us/raw');
const wikiVenues = JSON.parse(fs.readFileSync(path.join(RAW_DIR, 'wiki-venues.json'), 'utf8'));
const domainLastHit = new Map();

// Known extra US tracks from 34 AGSC track codes or common omissions
const EXTRA_TITLES = [
  'Mahoning Valley Race Course',
  'Colonial Downs',
  'Emerald Downs',
  'Prairie Meadows',
  'Sunland Park Racetrack & Casino',
  'Zia Park',
  'Mountaineer Casino, Racetrack and Resort',
  'Penn National Race Course',
  'Presque Isle Downs',
  'Canterbury Park',
  'Running Aces Casino, Hotel & Racetrack',
  'Plainridge Park Casino',
  'Harrah\'s Hoosier Park',
  'Horseshoe Indianapolis',
  'Oak Grove Racing, Gaming & Hotel',
  'Cumberland Run',
  'Grants Pass Downs',
  'Wyoming Downs',
  'Rillito Park',
  'Turf Paradise',
  'Louisiana Downs',
  'Delta Downs',
  'Evangeline Downs',
  'Retama Park',
  'Gillespie County Fair',
  'Fair Meadows at Tulsa',
  'Will Rogers Downs',
  'Albuquerque Downs',
  'Ruidoso Downs',
  'SunRay Park',
  'Arapahoe Park',
  'Belterra Park',
  'Scioto Downs',
  'Miami Valley Gaming',
  'Northfield Park',
  'Dayton Raceway',
  'Meadows Racetrack and Casino',
  'Mohegan Pennsylvania',
  'Harrah\'s Philadelphia',
  'Tioga Downs',
  'Vernon Downs',
  'Batavia Downs',
  'Buffalo Raceway',
  'Monticello Raceway',
  'Yonkers Raceway',
  'Saratoga Casino Hotel',
  'Saratoga Race Course',
  'Harrington Raceway',
  'Dover Downs',
  'Rosecroft Raceway',
  'Ocean Downs',
  'Bangor Raceway',
  'Scarborough Downs',
  'First Tracks Cumberland',
  'Northville Downs',
  'Century Downs',
  'Freehold Raceway',
  'Meadowlands Racetrack',
  'Hawthorne Race Course',
  'Fairmount Park Racetrack',
  'FanDuel Sportsbook and Horse Racing',
  'Arlington Park',
  'Golden Gate Fields',
  'Cal Expo',
  'Pleasanton Racetrack',
  'Alameda County Fair',
  'Sonoma County Fair',
  'Fresno Fair',
  'Ferndale',
  'Los Alamitos Race Course',
  'Aqueduct Racetrack',
  'Belmont Park',
  'Pimlico Race Course',
  'Laurel Park (racetrack)',
  'Timonium Race Course',
  'Calder Race Course',
  'Gulfstream Park West',
  'Pompano Park',
  'Hialeah Park Race Track',
  'Arizona Downs',
  'Suffolk Downs',
  'Fonner Park',
  'Columbus Races',
  'Atokad Park',
  'Horsemen\'s Park',
  'FairPlay Park',
  'Lincoln Race Course',
  'Legacy Downs',
  'Chippewa Downs',
  'North Dakota Horse Park',
  'Sweetwater Downs',
  'Energy Downs',
  'Bally\'s Arapahoe Park',
];

const titles = [...new Set([
  ...wikiVenues.entries.map((e) => e.wiki_title).filter(Boolean),
  ...EXTRA_TITLES,
])];

console.log(`Querying Wikipedia API for ${titles.length} venue titles...`);

const pages = {};
for (let i = 0; i < titles.length; i += 40) {
  const chunk = titles.slice(i, i + 40);
  const url =
    'https://en.wikipedia.org/w/api.php?action=query&redirects=1&format=json' +
    '&prop=coordinates|pageprops|info|extracts' +
    '&inprop=url&ppprop=wikibase_item&exintro=1&explaintext=1&exchars=700' +
    '&titles=' + encodeURIComponent(chunk.join('|'));
  const res = await rateLimitedFetch(url, domainLastHit);
  if (!res.ok) {
    console.warn(`Batch ${i} HTTP ${res.status}`);
    continue;
  }
  const data = await res.json();
  const redirects = new Map((data.query?.redirects ?? []).map((r) => [r.from, r.to]));
  const normalized = new Map((data.query?.normalized ?? []).map((r) => [r.from, r.to]));
  const pageObjs = Object.values(data.query?.pages ?? {});
  for (const p of pageObjs) {
    if (p.missing !== undefined) continue;
    pages[p.title] = {
      title: p.title,
      url: p.fullurl ?? `https://en.wikipedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, '_'))}`,
      lat: p.coordinates?.[0]?.lat ?? null,
      lng: p.coordinates?.[0]?.lon ?? null,
      wikibase_item: p.pageprops?.wikibase_item ?? null,
      extract: (p.extract ?? '').replace(/\s+/g, ' ').trim(),
    };
  }
  // Record redirect mappings
  for (const t of chunk) {
    const n = normalized.get(t) ?? t;
    const r = redirects.get(n) ?? n;
    if (r !== t && pages[r]) {
      pages[t] = { ...pages[r], redirected_from: t };
    }
  }
  console.log(`  fetched batch ${i + 1}-${Math.min(i + 40, titles.length)}`);
}

// Fetch missing coordinates from Wikidata P625
const missingQids = [...new Set(
  Object.values(pages)
    .filter((p) => (p.lat === null || p.lng === null) && p.wikibase_item)
    .map((p) => p.wikibase_item)
)];

console.log(`Querying Wikidata for ${missingQids.length} missing coordinates...`);
const qCoords = {};
for (let i = 0; i < missingQids.length; i += 40) {
  const chunk = missingQids.slice(i, i + 40);
  const url = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${chunk.join('|')}&props=claims&format=json`;
  const res = await rateLimitedFetch(url, domainLastHit);
  if (!res.ok) continue;
  const data = await res.json();
  for (const [qid, ent] of Object.entries(data.entities ?? {})) {
    const p625 = ent.claims?.P625?.[0]?.mainsnak?.datavalue?.value;
    if (p625 && typeof p625.latitude === 'number') {
      qCoords[qid] = { lat: p625.latitude, lng: p625.longitude };
    }
  }
}

for (const p of Object.values(pages)) {
  if ((p.lat === null || p.lng === null) && p.wikibase_item && qCoords[p.wikibase_item]) {
    p.lat = qCoords[p.wikibase_item].lat;
    p.lng = qCoords[p.wikibase_item].lng;
    p.coords_source = 'wikidata-P625';
  }
}

const out = {
  fetched_at: new Date().toISOString(),
  wiki_source_url: wikiVenues.source_url,
  tbCount: wikiVenues.tbCount,
  harnessCount: wikiVenues.harnessCount,
  entries: wikiVenues.entries.map((e) => ({
    ...e,
    wiki_info: pages[e.wiki_title] ?? null,
  })),
  extra_pages: Object.fromEntries(
    EXTRA_TITLES.filter((t) => pages[t]).map((t) => [t, pages[t]])
  ),
};

fs.writeFileSync(path.join(RAW_DIR, 'wiki-venues-enriched.json'), JSON.stringify(out, null, 2));
console.log('Saved wiki-venues-enriched.json with', out.entries.length, 'entries and', Object.keys(out.extra_pages).length, 'extra pages.');
