import fs from 'node:fs';
import path from 'node:path';
import { normalizeName, distanceToMeters } from './lib/csv.mjs';

const RAW_DIR = path.resolve('scripts/data/us/raw');
const WORK_DIR = path.resolve('scripts/data/us/work');
fs.mkdirSync(WORK_DIR, { recursive: true });

const agsc = JSON.parse(fs.readFileSync(path.join(RAW_DIR, 'agsc-2027.json'), 'utf8'));
const wikiGraded = JSON.parse(fs.readFileSync(path.join(RAW_DIR, 'wiki-graded-2026.json'), 'utf8'));
const wikiVenues = JSON.parse(fs.readFileSync(path.join(RAW_DIR, 'wiki-venues-enriched.json'), 'utf8'));

// Map AGSC track codes to canonical Wikipedia/common track matchers
const TRACK_ALIASES = {
  BEL: /belmont|aqueduct/i,
  SAR: /saratoga/i,
  SA: /santa anita/i,
  DMR: /del mar/i,
  LRC: /los alamitos/i,
  CD: /churchill downs/i,
  KEE: /keeneland/i,
  KD: /kentucky downs/i,
  ELP: /ellis park/i,
  TP: /turfway/i,
  GP: /gulfstream/i,
  TAM: /tampa bay/i,
  FG: /fair grounds/i,
  OP: /oaklawn/i,
  HOU: /sam houston/i,
  LS: /lone star/i,
  RP: /remington/i,
  SUN: /sunland/i,
  ZIA: /zia/i,
  LRL: /laurel/i,
  PIM: /pimlico/i,
  MTH: /monmouth/i,
  PRX: /parx/i,
  PEN: /penn national/i,
  PID: /presque isle/i,
  DEL: /delaware park/i,
  CNL: /colonial downs/i,
  CT: /charles town/i,
  MNR: /mountaineer/i,
  IND: /indianapolis/i,
  TDN: /thistledown/i,
  MVR: /mahoning/i,
  PRM: /prairie meadows/i,
  EMD: /emerald downs/i,
};

// Strip sponsor prefixes/suffixes for matching against Wikipedia names
function matchKey(rawName) {
  let s = rawName
    .replace(/\bPRESENTED BY\b.*$/i, '')
    .replace(/\bP\.?\s*B\.?\s*.*$/i, '')
    .replace(/^(DRAFTKINGS|LONGINES|TOYOTA|CLAIBORNE|DARLEY|CENTRAL BANK|JUDDMONTE|RESOLUTE RACING|B\. WAYNE HUGHES|BAIRD|FANDUEL|TWINSPIRES|CURLIN|SPENDTHRIFT|GODOLPHIN|FASIG-TIPTON|COOLMORE|HILL 'N' DALE|STALLIONS|PREMIER)\s+/i, '')
    .replace(/^KENTUCKY DOWNS\s+/i, '');
  return normalizeName(s);
}

const usedWiki = new Set();
const matchedRaces = agsc.races.map((r) => {
  const rk = matchKey(r.raw_name);
  const rkFull = normalizeName(r.raw_name);
  const trackRe = TRACK_ALIASES[r.track_code];
  let best = null;
  let bestScore = 0;

  for (let i = 0; i < wikiGraded.races.length; i++) {
    const w = wikiGraded.races[i];
    const wk = matchKey(w.name);
    const wkFull = normalizeName(w.name);
    const sameTrack = trackRe ? trackRe.test(w.track_raw) : false;

    let score = 0;
    if (wk === rk && sameTrack) score = 100;
    else if (wkFull === rkFull && sameTrack) score = 98;
    else if (wk === rk) score = 70;
    else if ((rk.includes(wk) || wk.includes(rk)) && wk.length >= 5 && sameTrack) score = 85;
    else if (sameTrack) {
      // Token overlap
      const rToks = new Set(rk.split(' ').filter((t) => t.length > 2));
      const wToks = new Set(wk.split(' ').filter((t) => t.length > 2));
      if (rToks.size > 0 && wToks.size > 0) {
        let inter = 0;
        for (const t of rToks) if (wToks.has(t)) inter++;
        const jaccard = inter / (rToks.size + wToks.size - inter);
        if (jaccard >= 0.6) score = 60 + Math.round(jaccard * 20);
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = { index: i, ...w, score };
    }
  }

  if (best && bestScore >= 70) {
    usedWiki.add(best.index);
    return {
      ...r,
      wiki_match: {
        name: best.name,
        wiki_title: best.wiki_title,
        grade_2026: best.grade_2026,
        distance_raw: best.distance_raw,
        distance_m: distanceToMeters(best.distance_raw),
        surface_raw: best.surface_raw,
        track_raw: best.track_raw,
        date_2026: best.date_2026,
        score: bestScore,
        source_url: best.source_url,
      },
    };
  }
  return { ...r, wiki_match: null };
});

const gradedMatched = matchedRaces.filter((r) => r.grade !== 'L' && r.wiki_match).length;
const gradedTotal = matchedRaces.filter((r) => r.grade !== 'L').length;
const listedMatched = matchedRaces.filter((r) => r.grade === 'L' && r.wiki_match).length;
const listedTotal = matchedRaces.filter((r) => r.grade === 'L').length;
console.log(`Matched from Wikipedia 2026 table: Graded ${gradedMatched}/${gradedTotal}, Listed ${listedMatched}/${listedTotal}`);

const unmatchedWiki = wikiGraded.races.filter((_, i) => !usedWiki.has(i));
console.log(`Unmatched Wikipedia 2026 US rows: ${unmatchedWiki.length}`);
fs.writeFileSync(path.join(WORK_DIR, 'wiki-unmatched-2026.json'), JSON.stringify(unmatchedWiki, null, 2));

const RACE_GROUPS = {
  'ny': new Set(['BEL', 'SAR']),
  'ca': new Set(['SA', 'DMR', 'LRC']),
  'ky': new Set(['CD', 'KEE', 'KD', 'ELP', 'TP']),
  'south': new Set(['GP', 'TAM', 'FG', 'OP', 'HOU', 'LS', 'RP', 'SUN', 'ZIA']),
  'east-midwest': new Set(['LRL', 'PIM', 'MTH', 'PRX', 'PEN', 'PID', 'DEL', 'CNL', 'CT', 'MNR', 'IND', 'TDN', 'MVR', 'PRM', 'EMD']),
};

for (const [group, codes] of Object.entries(RACE_GROUPS)) {
  const subset = matchedRaces.filter((r) => codes.has(r.track_code));
  fs.writeFileSync(path.join(WORK_DIR, `races-${group}-todo.json`), JSON.stringify(subset, null, 2));
  const unmatchedCount = subset.filter((r) => !r.wiki_match).length;
  console.log(`  races-${group}-todo.json: ${subset.length} races (${unmatchedCount} without wiki_match)`);
}

const VENUE_GROUPS = {
  northeast: new Set(['New York', 'New Jersey', 'Pennsylvania', 'Delaware', 'Maryland', 'Maine', 'Massachusetts', 'Virginia', 'West Virginia']),
  southeast: new Set(['Kentucky', 'Florida', 'Louisiana', 'Arkansas']),
  midwest: new Set(['Ohio', 'Indiana', 'Illinois', 'Iowa', 'Minnesota', 'Nebraska', 'North Dakota']),
  southwest: new Set(['Texas', 'Oklahoma', 'New Mexico', 'Arizona', 'Colorado', 'Wyoming']),
  west: new Set(['California', 'Washington', 'Oregon']),
};

const assigned = new Set();
for (const [group, states] of Object.entries(VENUE_GROUPS)) {
  const subset = wikiVenues.entries.filter((e) => {
    if (states.has(e.state)) {
      assigned.add(e);
      return true;
    }
    return false;
  });
  fs.writeFileSync(path.join(WORK_DIR, `venues-${group}-todo.json`), JSON.stringify(subset, null, 2));
  console.log(`  venues-${group}-todo.json: ${subset.length} entries`);
}

const unassignedVenues = wikiVenues.entries.filter((e) => !assigned.has(e));
if (unassignedVenues.length > 0) {
  console.warn('UNASSIGNED VENUES:', unassignedVenues);
}
