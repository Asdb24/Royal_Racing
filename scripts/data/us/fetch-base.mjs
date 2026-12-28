import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { rateLimitedFetch } from './lib/csv.mjs';

const RAW_DIR = path.resolve('scripts/data/us/raw');
fs.mkdirSync(RAW_DIR, { recursive: true });

const domainLastHit = new Map();

function decodeHtmlEntities(s) {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&#8217;/g, "'")
    .replace(/&#8216;/g, "'")
    .replace(/&#8220;/g, '"')
    .replace(/&#8221;/g, '"')
    .replace(/&nbsp;/g, ' ');
}

function cleanWikiText(raw) {
  return raw
    .replace(/\{\{efn\|[\s\S]*?\}\}/gi, '')
    .replace(/<ref[^>]*\/>/gi, '')
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '')
    .replace(/\{\{sort\|[^|]+\|([\s\S]*?)\}\}/gi, '$1')
    .replace(/\{\{frac\|(\d+)\|(\d+)\|(\d+)\}\}/gi, '$1 $2/$3')
    .replace(/\{\{frac\|(\d+)\|(\d+)\}\}/gi, '$1/$2')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/'''?|''/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseWikiDate(str) {
  const s = cleanWikiText(str);
  const months = {
    january: '01', february: '02', march: '03', april: '04',
    may: '05', june: '06', july: '07', august: '08',
    september: '09', october: '10', november: '11', december: '12',
    jan: '01', feb: '02', mar: '03', apr: '04',
    jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
  };
  let m = s.match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);
  if (m && months[m[2].toLowerCase()]) {
    return `${m[3]}-${months[m[2].toLowerCase()]}-${m[1].padStart(2, '0')}`;
  }
  m = s.match(/([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})/);
  if (m && months[m[1].toLowerCase()]) {
    return `${m[3]}-${months[m[1].toLowerCase()]}-${m[2].padStart(2, '0')}`;
  }
  return '';
}

async function fetchAgsc2027() {
  const url = 'https://www.thoroughbreddailynews.com/wp-content/uploads/2026/12/2027-U.S.-Graded-and-Listed-Races.pdf';
  console.log('Fetching AGSC 2027 PDF from TDN...');
  const res = await rateLimitedFetch(url, domainLastHit);
  if (!res.ok) throw new Error(`TDN PDF HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const pdfPath = path.join(RAW_DIR, '2027-us-graded-listed.pdf');
  fs.writeFileSync(pdfPath, buf);

  const txt = execFileSync('pdftotext', ['-table', '-enc', 'UTF-8', pdfPath, '-'], { encoding: 'utf8' });
  const lines = txt.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const races = [];
  const unmatched = [];
  const counts = { 1: 0, 2: 0, 3: 0, L: 0, LR: 0 };

  for (const line of lines) {
    if (/^2027 U\.S\.|^2027$|^Division\s+Status|^Page \d+/.test(line)) continue;
    const m = line.match(/^([A-Z0-9/ ]+?)\s{2,}(1|2|3|L|LR)\s{2,}(.+?)\s{2,}([A-Z]{2,4})$/);
    if (!m) {
      unmatched.push(line);
      continue;
    }
    const [, division, status, rawName, track] = m;
    counts[status]++;
    races.push({
      id: races.length + 1,
      division: division.replace(/\s+/g, ' ').trim(),
      status,
      grade: status === '1' ? 'G1' : status === '2' ? 'G2' : status === '3' ? 'G3' : 'L',
      restricted: status === 'LR',
      raw_name: rawName.replace(/\s+/g, ' ').trim(),
      track_code: track.trim(),
      source_url: url,
    });
  }

  const out = { fetched_at: new Date().toISOString(), source_url: url, counts, unmatched, races };
  fs.writeFileSync(path.join(RAW_DIR, 'agsc-2027.json'), JSON.stringify(out, null, 2));
  console.log('AGSC 2027 counts:', counts, 'unmatched:', unmatched.length);
  if (unmatched.length > 0) console.log('Unmatched lines:', unmatched);
  const graded = counts[1] + counts[2] + counts[3];
  const listed = counts.L + counts.LR;
  if (graded !== 408 || listed !== 208 || unmatched.length !== 0) {
    throw new Error(`Unexpected AGSC 2027 counts: graded=${graded} listed=${listed} unmatched=${unmatched.length}`);
  }
}

async function fetchAbrChanges() {
  const url = 'https://www.americasbestracing.net/node/73670';
  console.log('Fetching ABR 2027 changes...');
  const res = await rateLimitedFetch(url, domainLastHit);
  if (!res.ok) throw new Error(`ABR HTTP ${res.status}`);
  const html = await res.text();
  const stripped = decodeHtmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<\/(?:p|li|h\d|div|br)>/gi, '\n')
      .replace(/<[^>]+>/g, '')
  );
  const start = stripped.indexOf('The committee reviewed 937');
  const end = stripped.indexOf('Related\n', start);
  const body = start >= 0 ? stripped.slice(start, end > start ? end : start + 5000) : '';
  const bodyLines = body.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  fs.writeFileSync(
    path.join(RAW_DIR, 'abr-2027-changes.json'),
    JSON.stringify({ fetched_at: new Date().toISOString(), source_url: url, lines: bodyLines }, null, 2)
  );
  console.log('ABR 2027 change lines:', bodyLines.length);
}

async function fetchWikiGraded2026() {
  const apiUrl = 'https://en.wikipedia.org/w/api.php?action=parse&page=List_of_American_and_Canadian_Graded_races&prop=wikitext&format=json';
  const pageUrl = 'https://en.wikipedia.org/wiki/List_of_American_and_Canadian_Graded_races';
  console.log('Fetching Wikipedia 2026 Graded races...');
  const res = await rateLimitedFetch(apiUrl, domainLastHit);
  if (!res.ok) throw new Error(`Wiki Graded HTTP ${res.status}`);
  const data = await res.json();
  const wt = data.parse.wikitext['*'];
  const blocks = wt.split(/\n\|-/);
  const races = [];
  const canadianTracks = /\(CA\)|Woodbine|Hastings|Century Mile|Assiniboia|Fort Erie|Northlands/i;

  for (const block of blocks) {
    const rawCells = block.split(/\n\|/).map((c) => c.trim()).filter(Boolean);
    if (rawCells.length < 9) continue;
    const rawNameCell = rawCells[0];
    if (rawNameCell.startsWith('!')) continue;
    const gradeRaw = cleanWikiText(rawCells[1]);
    if (!/^(I|II|III)$/.test(gradeRaw)) continue;
    const track = cleanWikiText(rawCells[7]);
    if (canadianTracks.test(track)) continue;

    // Extract wiki link title from name cell if present
    const linkMatch = rawNameCell.match(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/);
    const wikiTitle = linkMatch ? linkMatch[1].trim() : '';
    const name = cleanWikiText(rawNameCell);
    const purse = cleanWikiText(rawCells[2]);
    const age = cleanWikiText(rawCells[3]);
    const sex = cleanWikiText(rawCells[4]);
    const distance = cleanWikiText(rawCells[5]);
    const surface = cleanWikiText(rawCells[6]);
    const dateRaw = cleanWikiText(rawCells[8]);
    const date2026 = parseWikiDate(dateRaw);

    races.push({
      name,
      wiki_title: wikiTitle,
      grade_2026: gradeRaw === 'I' ? 'G1' : gradeRaw === 'II' ? 'G2' : 'G3',
      purse,
      age,
      sex,
      distance_raw: distance,
      surface_raw: surface,
      track_raw: track,
      date_raw: dateRaw,
      date_2026: date2026,
      source_url: pageUrl,
    });
  }

  fs.writeFileSync(
    path.join(RAW_DIR, 'wiki-graded-2026.json'),
    JSON.stringify({ fetched_at: new Date().toISOString(), source_url: pageUrl, count: races.length, races }, null, 2)
  );
  console.log('Wikipedia US 2026 graded races parsed:', races.length);
}

async function fetchWikiVenues() {
  const apiUrl = 'https://en.wikipedia.org/w/api.php?action=parse&page=List_of_horse_racing_venues&prop=wikitext&format=json';
  const pageUrl = 'https://en.wikipedia.org/wiki/List_of_horse_racing_venues';
  console.log('Fetching Wikipedia List_of_horse_racing_venues...');
  const res = await rateLimitedFetch(apiUrl, domainLastHit);
  if (!res.ok) throw new Error(`Wiki Venues HTTP ${res.status}`);
  const data = await res.json();
  const wt = data.parse.wikitext['*'];
  const start = wt.indexOf('==United States==');
  if (start === -1) throw new Error('Could not find ==United States== section');
  const rest = wt.slice(start + '==United States=='.length);
  const endRel = rest.search(/\n==[^=]/);
  const us = endRel === -1 ? rest : rest.slice(0, endRel);

  const lines = us.split(/\r?\n/);
  let discipline = '';
  let state = '';
  const entries = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const h3 = line.match(/^===\s*([^=]+?)\s*===$/);
    if (h3) {
      discipline = /harness/i.test(h3[1]) ? 'harness' : 'gallop';
      state = '';
      continue;
    }
    const h4 = line.match(/^====\s*([^=]+?)\s*====$/);
    if (h4) {
      state = h4[1].trim();
      continue;
    }
    if (line.startsWith('*')) {
      const text = line.replace(/^\*+\s*/, '');
      const linkMatch = text.match(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/);
      const wikiTitle = linkMatch ? linkMatch[1].trim() : '';
      const displayName = cleanWikiText(linkMatch ? (linkMatch[2] || linkMatch[1]) : text);
      entries.push({
        discipline,
        state,
        wiki_title: wikiTitle,
        name: displayName,
        raw_line: text,
        note: cleanWikiText(text),
        source_url: pageUrl,
      });
    }
  }

  const tbCount = entries.filter((e) => e.discipline === 'gallop').length;
  const harnessCount = entries.filter((e) => e.discipline === 'harness').length;
  fs.writeFileSync(
    path.join(RAW_DIR, 'wiki-venues.json'),
    JSON.stringify({ fetched_at: new Date().toISOString(), source_url: pageUrl, tbCount, harnessCount, entries }, null, 2)
  );
  console.log(`Wikipedia US venues parsed: thoroughbred=${tbCount}, harness=${harnessCount}, total=${entries.length}`);
}

await fetchAgsc2027();
await fetchAbrChanges();
await fetchWikiGraded2026();
await fetchWikiVenues();
console.log('Done fetching base sources.');
