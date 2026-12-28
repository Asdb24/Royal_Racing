// Fetches open historical sources for the 129 US venues (excl. churchill-downs & belmont-park)
// Uses MediaWiki prop=revisions (no extracts throttle) + official websites + key races/horses.
// Rate-limited to >= 1500ms per hostname, respects 403/429 and blocked domains.
import fs from 'node:fs';
import path from 'node:path';
import { parseCsv } from '../us/lib/csv.mjs';

const RAW_DIR = path.resolve('scripts/data/us-history/raw');
const WIKI_DIR = path.join(RAW_DIR, 'wiki');
const WEB_DIR = path.join(RAW_DIR, 'web');
const RACES_DIR = path.join(RAW_DIR, 'races');
fs.mkdirSync(WIKI_DIR, { recursive: true });
fs.mkdirSync(WEB_DIR, { recursive: true });
fs.mkdirSync(RACES_DIR, { recursive: true });

const USER_AGENT = 'RoyalRacingDataCollector/1.0 (historical-schedule-index)';
const MIN_GAP_MS = 1500;
const BLOCKED_DOMAIN_RE =
  /(?:^|\/\/|\.)(?:toba\.org|bloodhorse\.com|equibase\.com|paulickreport\.com|twinspires\.com|ftboa\.com|brisnet\.com|theracingbiz\.com|nyra\.com)(?:\/|$)/i;

const domainLastHit = new Map();
const blockedHosts = new Set();

async function rateLimitedFetch(url, opts = {}) {
  const u = new URL(url);
  const host = u.hostname.toLowerCase();
  if (BLOCKED_DOMAIN_RE.test(url) || blockedHosts.has(host)) {
    return { skipped: true, status: 403, url, text: '' };
  }
  const last = domainLastHit.get(host) ?? 0;
  const wait = MIN_GAP_MS - (Date.now() - last);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  domainLastHit.set(host, Date.now());
  try {
    const res = await fetch(url, {
      ...opts,
      redirect: 'follow',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/json,application/xhtml+xml,*/*;q=0.5',
        ...(opts.headers ?? {}),
      },
      signal: AbortSignal.timeout(25000),
    });
    if (res.status === 403) {
      blockedHosts.add(host);
      await res.body?.cancel().catch(() => {});
      return { skipped: false, status: 403, url: res.url, text: '' };
    }
    if (res.status === 429) {
      const ra = res.headers.get('retry-after');
      await res.body?.cancel().catch(() => {});
      return { skipped: false, status: 429, url: res.url, text: '', retryAfter: ra };
    }
    const text = res.ok ? await res.text() : '';
    if (!res.ok) await res.body?.cancel().catch(() => {});
    return { skipped: false, status: res.status, url: res.url, text };
  } catch (err) {
    return { skipped: false, status: null, url, text: '', error: err.message };
  }
}

function stripHtmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr|section|article)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
}

function cleanWikitext(wt) {
  // Preserve key citations URLs found inside <ref>...</ref> for optional 2-source discovery,
  // while keeping readable prose clean and compact.
  const refUrls = [];
  const urlRe = /https?:\/\/[^\s|}<>"']+/g;
  const refMatches = wt.match(/<ref[^>]*>[\s\S]*?<\/ref>/gi) ?? [];
  for (const m of refMatches) {
    const urls = m.match(urlRe) ?? [];
    for (const u of urls) {
      if (!BLOCKED_DOMAIN_RE.test(u) && !refUrls.includes(u)) refUrls.push(u);
    }
  }
  const text = wt
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<ref[^>]*\/>/gi, '')
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '')
    .replace(/\[\[File:[^\]]*\]\]/gi, '')
    .replace(/\[\[Image:[^\]]*\]\]/gi, '')
    .replace(/\[\[Category:[^\]]*\]\]/gi, '')
    .replace(/\{\{convert\|([^|{}]+)\|([^|{}]+)(?:\|[^{}]*)?\}\}/gi, '$1 $2')
    .replace(/\{\{cite[^{}]*\}\}/gi, '')
    .replace(/\{\{reflist[^{}]*\}\}/gi, '')
    .replace(/\{\{sfn[^{}]*\}\}/gi, '')
    .replace(/\[\[(?:[^|\]]*\|)?([^\]]+)\]\]/g, '$1')
    .replace(/'{2,5}/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const refSection =
    refUrls.length > 0
      ? `\n\n--- REF URLS (unblocked, sample) ---\n${refUrls.slice(0, 40).join('\n')}\n`
      : '';
  return text + refSection;
}

function wikiTitleFromUrl(url) {
  try {
    const u = new URL(url);
    if (u.hostname !== 'en.wikipedia.org') return null;
    if (!u.pathname.startsWith('/wiki/')) return null;
    return decodeURIComponent(u.pathname.slice('/wiki/'.length)).split('#')[0];
  } catch {
    return null;
  }
}

function safeName(s) {
  return s.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
}

async function fetchWikiRevisions(titles) {
  const unique = Array.from(new Set(titles.filter(Boolean)));
  const results = new Map();
  for (let i = 0; i < unique.length; i += 10) {
    const batch = unique.slice(i, i + 10);
    const params = new URLSearchParams({
      action: 'query',
      prop: 'revisions|info',
      rvprop: 'content',
      rvslots: 'main',
      inprop: 'url',
      redirects: '1',
      format: 'json',
      formatversion: '2',
      titles: batch.join('|'),
    });
    const apiUrl = `https://en.wikipedia.org/w/api.php?${params.toString()}`;
    let res = await rateLimitedFetch(apiUrl, { headers: { Accept: 'application/json' } });
    if (res.status === 429) {
      const waitSec = Math.min(Number(res.retryAfter) || 10, 20);
      console.log(`  [WIKI 429] Waiting ${waitSec}s then retrying once...`);
      await new Promise((r) => setTimeout(r, waitSec * 1000));
      res = await rateLimitedFetch(apiUrl, { headers: { Accept: 'application/json' } });
    }
    if (res.status !== 200 || !res.text) {
      console.log(`  [WIKI BATCH ERR ${res.status}] ${batch.join(', ')}`);
      continue;
    }
    const data = JSON.parse(res.text);
    const normMap = new Map();
    for (const n of data.query?.normalized ?? []) normMap.set(n.from, n.to);
    const redirMap = new Map();
    for (const r of data.query?.redirects ?? []) redirMap.set(r.from, r.to);
    const pagesByTitle = new Map();
    for (const page of data.query?.pages ?? []) {
      if (page.missing) continue;
      pagesByTitle.set(page.title, page);
    }
    for (const orig of batch) {
      let cur = orig.replaceAll('_', ' ');
      cur = normMap.get(cur) ?? cur;
      const seen = new Set();
      while (redirMap.has(cur) && !seen.has(cur)) {
        seen.add(cur);
        cur = redirMap.get(cur);
      }
      const page = pagesByTitle.get(cur);
      const wt = page?.revisions?.[0]?.slots?.main?.content;
      if (page && wt) {
        results.set(orig, {
          title: page.title,
          url:
            page.fullurl ??
            `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title.replaceAll(' ', '_'))}`,
          content: cleanWikitext(wt),
        });
      }
    }
    console.log(`  fetched batch ${i + 1}-${Math.min(i + 10, unique.length)} / ${unique.length} (got ${results.size})`);
  }
  return results;
}

async function searchWiki(query) {
  const params = new URLSearchParams({
    action: 'query',
    list: 'search',
    srsearch: query,
    srlimit: '3',
    format: 'json',
    formatversion: '2',
  });
  const res = await rateLimitedFetch(`https://en.wikipedia.org/w/api.php?${params.toString()}`, {
    headers: { Accept: 'application/json' },
  });
  if (res.status !== 200 || !res.text) return [];
  try {
    const data = JSON.parse(res.text);
    return (data.query?.search ?? []).map((s) => s.title);
  } catch {
    return [];
  }
}

const KEY_RACE_AND_HORSE_WIKI = [
  'Travers_Stakes',
  'Preakness_Stakes',
  'Santa_Anita_Handicap',
  'Santa_Anita_Derby',
  'Pacific_Classic_Stakes',
  'Blue_Grass_Stakes',
  'Florida_Derby',
  'Pegasus_World_Cup',
  'Arkansas_Derby',
  'Wood_Memorial_Stakes',
  'Arlington_Million',
  'Haskell_Stakes',
  'Louisiana_Derby',
  'Washington,_D.C._International_Stakes',
  "Breeders'_Cup",
  "Breeders'_Cup_Classic",
  'Pennsylvania_Derby',
  'Cotillion_Stakes',
  'Delaware_Handicap',
  'Charles_Town_Classic',
  'West_Virginia_Derby',
  'Indiana_Derby',
  'Texas_Mile_Stakes',
  'Iowa_Derby',
  'Oklahoma_Derby',
  'Virginia_Derby',
  'Sunland_Park_Derby',
  'Kentucky_Turf_Cup_Stakes',
  'Tampa_Bay_Derby',
  'Los_Alamitos_Futurity',
  'Jeff_Ruby_Steaks',
  'Little_Brown_Jug_(harness_race)',
  'Hambletonian_Stakes',
  'Kentucky_Futurity',
  'All_American_Futurity',
  "Man_o'_War",
  'Secretariat_(horse)',
  'Seattle_Slew',
  'Affirmed',
  'Citation_(horse)',
  'American_Pharoah',
  'Justify_(horse)',
  'Zenyatta',
  'Flightline_(horse)',
  'Ruffian_(horse)',
  'Authentic_(racehorse)',
  'Animal_Kingdom_(horse)',
  'Rich_Strike',
  'Aristides_(horse)',
];

async function main() {
  const venues = parseCsv(fs.readFileSync('data/venues-us.csv', 'utf8')).records.filter(
    (v) => v.slug !== 'churchill-downs' && v.slug !== 'belmont-park',
  );
  console.log(`Loaded ${venues.length} target US venues.`);

  const wikiTitleToSlugs = new Map();
  const nonWikiVenues = [];
  for (const v of venues) {
    const t = wikiTitleFromUrl(v.source_url);
    if (t) {
      const list = wikiTitleToSlugs.get(t) ?? [];
      list.push(v.slug);
      wikiTitleToSlugs.set(t, list);
    } else {
      nonWikiVenues.push(v);
    }
  }

  console.log(`Pass 1: Fetching ${wikiTitleToSlugs.size} venue Wikipedia revisions...`);
  const venueWikiResults = await fetchWikiRevisions(Array.from(wikiTitleToSlugs.keys()));
  const index = { venues: {}, races: {}, blockedHosts: [] };

  for (const [origTitle, slugs] of wikiTitleToSlugs.entries()) {
    const info = venueWikiResults.get(origTitle);
    if (!info) continue;
    for (const slug of slugs) {
      const outPath = path.join(WIKI_DIR, `${slug}.txt`);
      fs.writeFileSync(outPath, `URL: ${info.url}\nTITLE: ${info.title}\n\n${info.content}\n`);
      index.venues[slug] = {
        wikiFile: path.relative(process.cwd(), outPath).replaceAll('\\', '/'),
        wikiUrl: info.url,
        wikiTitle: info.title,
        length: info.content.length,
      };
    }
  }
  console.log(`  Got ${Object.keys(index.venues).length} venue Wikipedia pages.`);

  // Pass 2: Official websites for non-Wiki venues FIRST (different hosts, fast!)
  console.log(`Pass 2: Fetching official sites for ${nonWikiVenues.length} non-Wiki venues...`);
  await Promise.all(
    nonWikiVenues.map(async (v) => {
      if (!index.venues[v.slug]) index.venues[v.slug] = {};
      index.venues[v.slug].officialUrl = v.source_url;
      const res = await rateLimitedFetch(v.source_url);
      if (res.status === 200 && res.text) {
        const plain = stripHtmlToText(res.text).slice(0, 25000);
        const outPath = path.join(WEB_DIR, `${v.slug}.txt`);
        fs.writeFileSync(outPath, `URL: ${res.url}\nSTATUS: 200\n\n${plain}\n`);
        index.venues[v.slug].webFile = path.relative(process.cwd(), outPath).replaceAll('\\', '/');
        index.venues[v.slug].webUrl = res.url;
        index.venues[v.slug].webLength = plain.length;
      } else {
        index.venues[v.slug].webStatus = res.status;
        index.venues[v.slug].webError = res.error ?? (res.skipped ? 'blocked' : null);
        console.log(`  [WEB ${res.status ?? 'ERR'}] ${v.slug}: ${v.source_url}`);
      }
    }),
  );

  // Pass 3: Search Wikipedia for non-Wiki venues
  console.log(`Pass 3: Searching Wikipedia for ${nonWikiVenues.length} non-Wiki venues...`);
  const candidateTitles = new Map();
  for (const v of nonWikiVenues) {
    const q = `${v.name_en} ${v.region} racing`;
    const hits = await searchWiki(q);
    if (hits.length > 0) candidateTitles.set(v.slug, hits);
  }
  const allCandTitles = Array.from(new Set(Array.from(candidateTitles.values()).flat()));
  console.log(`  Found ${allCandTitles.length} candidate Wikipedia titles; fetching revisions...`);
  const candResults = await fetchWikiRevisions(allCandTitles);
  for (const v of nonWikiVenues) {
    const hits = candidateTitles.get(v.slug) ?? [];
    const saved = [];
    for (const h of hits) {
      const info = candResults.get(h);
      if (!info) continue;
      const outPath = path.join(WIKI_DIR, `${v.slug}__search_${safeName(h)}.txt`);
      fs.writeFileSync(outPath, `URL: ${info.url}\nTITLE: ${info.title}\n\n${info.content}\n`);
      saved.push({
        title: info.title,
        url: info.url,
        file: path.relative(process.cwd(), outPath).replaceAll('\\', '/'),
        length: info.content.length,
      });
    }
    index.venues[v.slug].wikiSearch = saved;
  }

  // Pass 4: Key race & US horse Wikipedia pages
  console.log(`Pass 4: Fetching ${KEY_RACE_AND_HORSE_WIKI.length} key race/horse Wikipedia revisions...`);
  const raceResults = await fetchWikiRevisions(KEY_RACE_AND_HORSE_WIKI);
  for (const [origTitle, info] of raceResults.entries()) {
    const outPath = path.join(RACES_DIR, `${safeName(origTitle)}.txt`);
    fs.writeFileSync(outPath, `URL: ${info.url}\nTITLE: ${info.title}\n\n${info.content}\n`);
    index.races[origTitle] = {
      title: info.title,
      url: info.url,
      file: path.relative(process.cwd(), outPath).replaceAll('\\', '/'),
      length: info.content.length,
    };
  }
  console.log(`  Got ${Object.keys(index.races).length} race/horse Wikipedia pages.`);

  index.blockedHosts = Array.from(blockedHosts);
  fs.writeFileSync(path.join(RAW_DIR, 'index.json'), JSON.stringify(index, null, 2));
  console.log(`Done! Saved raw/index.json. Blocked hosts: ${index.blockedHosts.join(', ') || 'none'}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
