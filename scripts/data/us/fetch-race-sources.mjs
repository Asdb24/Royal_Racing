import fs from 'node:fs';
import path from 'node:path';
import { rateLimitedFetch, slugify, normalizeName, distanceToMeters } from './lib/csv.mjs';

const RAW_DIR = path.resolve('scripts/data/us/raw');
const WORK_DIR = path.resolve('scripts/data/us/work');
const domainLastHit = new Map();

function cleanWikiNameForSearch(rawName) {
  return rawName
    .replace(/\bPRESENTED BY\b.*$/i, '')
    .replace(/^(DRAFTKINGS|LONGINES|TOYOTA|CLAIBORNE|DARLEY|CENTRAL BANK|JUDDMONTE|RESOLUTE RACING|B\. WAYNE HUGHES|BAIRD|FANDUEL|TWINSPIRES|CURLIN|SPENDTHRIFT|GODOLPHIN|FASIG-TIPTON|COOLMORE|HILL 'N' DALE|STALLIONS|PREMIER)\s+/i, '')
    .replace(/^KENTUCKY DOWNS\s+/i, '')
    .replace(/\bS\.$/i, 'Stakes')
    .replace(/\bH\.$/i, 'Handicap')
    .replace(/\bINVITATIONAL\b/i, 'Invitational')
    .replace(/\s+/g, ' ')
    .trim();
}

function toTitleCase(s) {
  const minor = new Set(['a', 'an', 'the', 'of', 'and', 'in', 'on', 'at', 'to', 'for', 'by', 'de', 'la', 'le']);
  return s
    .toLowerCase()
    .split(' ')
    .map((w, i) => {
      if (i > 0 && minor.has(w)) return w;
      return w.replace(/^[a-z]/, (c) => c.toUpperCase());
    })
    .join(' ');
}

function parseInfoboxField(wt, fieldRe) {
  const m = wt.match(new RegExp(`\\|\\s*(?:${fieldRe})\\s*=\\s*([^\\n|]+)`, 'i'));
  if (!m) return '';
  return m[1]
    .replace(/<ref[^>]*\/>/gi, '')
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '')
    .replace(/\{\{convert\|([^|]+)\|([^|]+)\|[^}]*\}\}/gi, '$1 $2')
    .replace(/\{\{frac\|(\d+)\|(\d+)\|(\d+)\}\}/gi, '$1 $2/$3')
    .replace(/\{\{frac\|(\d+)\|(\d+)\}\}/gi, '$1/$2')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/&nbsp;/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchHrnPages() {
  const out = { results: [], schedule: [] };
  for (const [key, url] of [
    ['results', 'https://www.horseracingnation.com/p/stakes-results'],
    ['schedule', 'https://www.horseracingnation.com/p/stakes-schedule'],
  ]) {
    try {
      const r = await rateLimitedFetch(url, domainLastHit);
      if (!r.ok) continue;
      const html = await r.text();
      const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
      for (const m of rows) {
        const cells = [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) =>
          c[1]
            .replace(/<[^>]+>/g, ' ')
            .replace(/&#0*39;/g, "'")
            .replace(/&amp;/g, '&')
            .replace(/&nbsp;/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
        );
        if (cells.length >= 5 && /\d{1,2}\/\d{1,2}\/202[67]/.test(cells[0])) {
          out[key].push({ cells, source_url: url });
        }
      }
      console.log(`HRN ${key}: ${out[key].length} rows`);
    } catch (e) {
      console.warn(`HRN ${key} failed:`, e.message);
    }
  }
  fs.writeFileSync(path.join(RAW_DIR, 'hrn-stakes-pages.json'), JSON.stringify(out, null, 2));
}

async function fetchWikiIndividualRaces() {
  const groups = ['ny', 'ca', 'ky', 'south', 'east-midwest'];
  const todo = [];
  for (const g of groups) {
    const arr = JSON.parse(fs.readFileSync(path.join(WORK_DIR, `races-${g}-todo.json`), 'utf8'));
    for (const r of arr) {
      if (!r.wiki_match) todo.push({ group: g, race: r });
    }
  }
  console.log(`Searching Wikipedia infoboxes for ${todo.length} unmatched races...`);

  // Batch query exact title candidates first (very fast: 40 per request)
  const candidatesById = new Map();
  const titleSet = new Set();
  for (const { race } of todo) {
    const base = toTitleCase(cleanWikiNameForSearch(race.raw_name));
    const cands = [
      base,
      base.replace(/\bS\.$/, 'Stakes'),
      base.replace(/\bStakes$/, 'Handicap'),
      base.replace(/\bOvernight Stakes$/, 'Stakes'),
      base.replace(/\bInvitational Stakes$/, 'Stakes'),
      base.replace(/\bMemorial Stakes$/, 'Memorial'),
    ];
    candidatesById.set(race.id, [...new Set(cands)]);
    for (const c of cands) titleSet.add(c);
  }

  const allTitles = [...titleSet];
  const pages = {};
  for (let i = 0; i < allTitles.length; i += 40) {
    const chunk = allTitles.slice(i, i + 40);
    const url =
      'https://en.wikipedia.org/w/api.php?action=query&redirects=1&format=json' +
      '&prop=revisions|info&rvprop=content&rvslots=main&inprop=url' +
      '&titles=' + encodeURIComponent(chunk.join('|'));
    try {
      const res = await rateLimitedFetch(url, domainLastHit);
      if (!res.ok) continue;
      const data = await res.json();
      const norm = new Map((data.query?.normalized ?? []).map((n) => [n.from, n.to]));
      const redir = new Map((data.query?.redirects ?? []).map((r) => [r.from, r.to]));
      for (const p of Object.values(data.query?.pages ?? {})) {
        if (p.missing !== undefined) continue;
        const wt = p.revisions?.[0]?.slots?.main?.['*'] ?? '';
        pages[p.title] = {
          title: p.title,
          url: p.fullurl ?? `https://en.wikipedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, '_'))}`,
          wt,
        };
      }
      for (const t of chunk) {
        const n = norm.get(t) ?? t;
        const r = redir.get(n) ?? n;
        if (r !== t && pages[r]) pages[t] = pages[r];
      }
    } catch (e) {
      console.warn(`Wiki batch ${i} failed:`, e.message);
    }
  }

  const enriched = {};
  let foundCount = 0;
  for (const { race } of todo) {
    const cands = candidatesById.get(race.id) ?? [];
    for (const c of cands) {
      const p = pages[c];
      if (!p) continue;
      if (!/Infobox horserace/i.test(p.wt)) continue;
      const dist = parseInfoboxField(p.wt, 'distance');
      const surf = parseInfoboxField(p.wt, 'surface|track_type');
      const loc = parseInfoboxField(p.wt, 'location');
      const dateStr = parseInfoboxField(p.wt, 'date|last_run|first_run');
      // Try finding 2026 date inside wikitext results table
      const m2026 = p.wt.match(/\|\s*(2026)\s*\|\|?[^\n]{0,40}/) || p.wt.match(/\[\[[^\]]*2026[^\]]*\]\]/) || p.wt.match(/(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2},?\s+2026/);
      enriched[race.id] = {
        wiki_title: p.title,
        source_url: p.url,
        distance_raw: dist,
        distance_m: distanceToMeters(dist),
        surface_raw: surf,
        location_raw: loc,
        date_hint: dateStr,
        year_2026_hint: m2026 ? m2026[0].replace(/\s+/g, ' ').slice(0, 80) : '',
      };
      foundCount++;
      break;
    }
  }

  fs.writeFileSync(path.join(RAW_DIR, 'wiki-individual-races.json'), JSON.stringify(enriched, null, 2));
  console.log(`Found ${foundCount}/${todo.length} individual Wikipedia horserace infoboxes.`);
}

async function fetchTdnSchedulePosts() {
  const queries = [
    '2027 stakes schedule',
    '2026 stakes schedule',
    'NYRA announces 2027',
    'Breeders Cup 2027 Belmont',
    'Preakness 2027 Laurel',
    'Santa Anita 2027 stakes',
    'Gulfstream Park 2027 stakes',
    'Oaklawn 2027 stakes',
  ];
  const posts = [];
  const seen = new Set();
  for (const q of queries) {
    const url = `https://www.thoroughbreddailynews.com/wp-json/wp/v2/posts?search=${encodeURIComponent(q)}&per_page=5`;
    try {
      const res = await rateLimitedFetch(url, domainLastHit);
      if (!res.ok) continue;
      const arr = await res.json();
      if (!Array.isArray(arr)) continue;
      for (const p of arr) {
        if (seen.has(p.id)) continue;
        seen.add(p.id);
        posts.push({
          id: p.id,
          date: p.date,
          title: p.title?.rendered,
          link: p.link,
          excerpt: (p.excerpt?.rendered ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(),
        });
      }
    } catch (e) {
      console.warn(`TDN query ${q} failed:`, e.message);
    }
  }
  fs.writeFileSync(path.join(RAW_DIR, 'tdn-schedule-posts.json'), JSON.stringify(posts, null, 2));
  console.log(`Saved ${posts.length} TDN schedule posts.`);
}

await fetchHrnPages();
await fetchWikiIndividualRaces();
await fetchTdnSchedulePosts();
console.log('Done fetching race enrichment sources.');
