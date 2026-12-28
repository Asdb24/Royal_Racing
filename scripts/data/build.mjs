// Unified 100%-offline builder for Royal Racing 2027 venues and season CSVs.
// Reads ONLY local files under scripts/data/raw/ and scripts/data/us/data/.
// Writes deterministically (UTF-8 no BOM, LF, RFC 4180):
//   data/venues.csv (156)
//   data/seasons/2027/jra-graded.csv (141)
//   data/seasons/2027/jra-listed.csv (62)
//   data/seasons/2027/nar-dirt.csv (46)
//   data/seasons/2027/us-graded.csv (408)
//   data/seasons/2027/us-listed.csv (208)

import fs from 'node:fs';
import path from 'node:path';
import { distanceToMeters, stringifyCsv, toSlug } from './lib/csv.mjs';
import { diffDays, projectTentativeDate } from './lib/tentative-date.mjs';
import {
  FLAT_EN_OVERRIDES,
  JRA_VENUE_EN_TO_SLUG,
  JRA_VENUE_JA_TO_SLUG,
  JUMP_MANUAL_EN,
  LISTED_NAME_EN,
  NAR_NAME_EN,
  NAR_VENUE_JA_TO_SLUG,
} from './lib/jp-mappings.mjs';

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

const JRA_GRADED_SOURCE = 'https://jra.jp/datafile/seiseki/replay/2027/jyusyo.html';
const JRA_LISTED_SOURCE = 'https://www.jra.go.jp/keiba/program/2027/pdf/listed.pdf';
const NAR_DIRT_SOURCE = 'https://www.jra.go.jp/keiba/program/2027/pdf/bangumi/kouryu.pdf';

const MONTH_MAP = {
  Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06',
  Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12',
};
const ACRONYMS = new Set(['NHK', 'CBC', 'II', 'TV', 'R.C.', 'BSN', 'JBC', 'CO.', 'LTD.']);
const LOWER_WORDS = new Set(['of', 'the', 'and', 'in', 'for']);

function toTitleCase(allCaps) {
  return allCaps
    .split(/\s+/)
    .map((word, idx) => {
      if (word.startsWith('(') && word.endsWith(')')) return word;
      if (word.startsWith('(')) return `(${toTitleCase(word.slice(1))}`;
      if (word.endsWith(')')) return `${toTitleCase(word.slice(0, -1))})`;
      const upper = word.toUpperCase();
      if (ACRONYMS.has(upper)) return upper;
      if (idx > 0 && LOWER_WORDS.has(word.toLowerCase())) return word.toLowerCase();
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');
}

function decodeHtmlEntities(s) {
  return s
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&#8544;', 'I')
    .replaceAll('&#8545;', 'II')
    .replaceAll('&#8546;', 'III');
}

function writeCsv(relPath, headers, rows) {
  const fullPath = path.resolve(relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, stringifyCsv(headers, rows), 'utf8');
}

// === 1. Build unified data/venues.csv (10 JRA + 15 NAR + 131 US = 156) ===
function buildVenues() {
  const jpVenues = JSON.parse(fs.readFileSync(path.resolve('scripts/data/raw/jp/venues-jp.json'), 'utf8'));
  const usGroups = ['northeast', 'southeast', 'midwest', 'southwest', 'west'];
  const usVenues = [];
  const seen = new Set(jpVenues.map((v) => v.slug));

  for (const g of usGroups) {
    const arr = JSON.parse(fs.readFileSync(path.resolve(`scripts/data/us/data/venues-${g}.json`), 'utf8'));
    for (const v of arr) {
      if (!v || !v.slug) continue;
      if (seen.has(v.slug)) throw new Error(`Duplicate venue slug across inputs: ${v.slug}`);
      seen.add(v.slug);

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

      usVenues.push({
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
      });
    }
  }

  usVenues.sort((a, b) => a.region.localeCompare(b.region) || a.slug.localeCompare(b.slug));
  const allVenues = [...jpVenues, ...usVenues];
  writeCsv('data/venues.csv', VENUE_HEADERS, allVenues);
  return allVenues;
}

// === 2. Build data/seasons/2027/jra-graded.csv (141) ===
function buildJraGraded() {
  const jpBuf = fs.readFileSync(path.resolve('scripts/data/raw/jp/jra-jyusyo-2027.html'));
  const enHtml = fs.readFileSync(path.resolve('scripts/data/raw/jp/jra-en-graded-2027.html'), 'utf8');

  const jpHtml = new TextDecoder('shift_jis').decode(jpBuf);
  if (jpHtml.includes('\uFFFD')) {
    throw new Error('Found U+FFFD replacement character decoding CP932 jra-jyusyo-2027.html');
  }

  const jpRows = [];
  for (const tr of (jpHtml.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) ?? []).slice(1)) {
    const dateTd = /<td class="date">([\s\S]*?)<\/td>/.exec(tr)?.[1];
    if (!dateTd) continue;
    const dm = /(\d{1,2})月(\d{1,2})日/.exec(dateTd);
    if (!dm) throw new Error(`Cannot parse JP date from: ${dateTd}`);
    const on_date = `2027-${dm[1].padStart(2, '0')}-${dm[2].padStart(2, '0')}`;

    const raceTd = /<td class="race">([\s\S]*?)<\/td>/.exec(tr)?.[1] ?? '';
    const gradeMatch = /<span class="grade_icon([^"]*)">([\s\S]*?)<\/span>(?:<\/span>)?/.exec(raceTd);
    if (!gradeMatch) throw new Error(`Cannot parse JP grade from: ${raceTd}`);
    const gradeClasses = gradeMatch[1] ?? '';
    const gradeRaw = decodeHtmlEntities(gradeMatch[2].replace(/<[^>]+>/g, '')).replace(/\s+/g, '');

    let grade;
    if (gradeRaw === 'GI' || gradeRaw === 'J・GI' || /\bg1\b/.test(gradeClasses)) grade = 'G1';
    else if (gradeRaw === 'GII' || gradeRaw === 'J・GII' || /\bg2\b/.test(gradeClasses)) grade = 'G2';
    else if (gradeRaw === 'GIII' || gradeRaw === 'J・GIII' || /\bg3\b/.test(gradeClasses)) grade = 'G3';
    else if (gradeRaw === 'L') grade = 'L';
    else throw new Error(`Unknown JP grade icon text: ${gradeRaw}`);

    const name_ja = decodeHtmlEntities(
      raceTd
        .replace(/<span class="grade_icon[^"]*">[\s\S]*?G&#854[456];<\/span>/, '')
        .replace(/<span class="grade_icon[^"]*">[\s\S]*?<\/span>/, '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<[^>]+>/g, '')
        .replace(/\s+/g, '')
        .trim(),
    );

    const venueJa = (/<td class="place">([\s\S]*?)<\/td>/.exec(tr)?.[1] ?? '').replace(/<[^>]+>/g, '').trim();
    const venue_slug = JRA_VENUE_JA_TO_SLUG[venueJa];
    if (!venue_slug) throw new Error(`Unknown JP venue: ${venueJa}`);

    const courseTd = /<td class="course">([\s\S]*?)<\/td>/.exec(tr)?.[1] ?? '';
    const surfaceJa = (/<span class="type">([\s\S]*?)<\/span>/.exec(courseTd)?.[1] ?? '').trim();
    let surface;
    let obstacle;
    if (surfaceJa === '芝') {
      surface = 'turf';
      obstacle = 'false';
    } else if (surfaceJa === 'ダ') {
      surface = 'dirt';
      obstacle = 'false';
    } else if (surfaceJa === '障') {
      surface = 'jump';
      obstacle = 'true';
    } else {
      throw new Error(`Unknown JP surface: ${surfaceJa}`);
    }

    const distMatch = /<\/span>([\d,]+)<span/.exec(courseTd);
    if (!distMatch) throw new Error(`Cannot parse JP distance from: ${courseTd}`);
    jpRows.push({
      on_date,
      name_ja,
      venue_slug,
      grade,
      surface,
      distance_m: distMatch[1].replaceAll(',', ''),
      obstacle,
    });
  }

  const enByKey = new Map();
  const trs = enHtml.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) ?? [];
  for (let i = 0; i < trs.length; i++) {
    const tr = trs[i];
    if (!tr.includes('tableScheduleWrap')) continue;
    const next = trs[i + 1] ?? '';
    const dateRaw = /<span class="textBold">([\s\S]*?)<\/span>/.exec(tr)?.[1]?.trim() ?? '';
    const dm = /^([A-Z][a-z]{2})\.?\s+(\d{1,2})$/.exec(dateRaw);
    if (!dm) throw new Error(`Cannot parse EN date: ${dateRaw}`);
    const on_date = `2027-${MONTH_MAP[dm[1]]}-${dm[2].padStart(2, '0')}`;

    const name_en = decodeHtmlEntities(
      tr
        .replace(/<span class="textBold">[\s\S]*?<\/span>/, '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<[^>]+>/g, '')
        .replace(/\s+/g, ' ')
        .trim(),
    );

    const tds = [...next.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) =>
      m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
    );
    const grade = tds[0];
    const venue_slug = JRA_VENUE_EN_TO_SLUG[tds[1].toUpperCase()];
    const dm2 = /^([\d,]+)\/(Turf|Dirt)$/i.exec(tds[2]);
    const distance_m = dm2[1].replaceAll(',', '');
    const surface = dm2[2].toLowerCase();

    enByKey.set(`${on_date}|${venue_slug}|${distance_m}`, { on_date, name_en, venue_slug, grade, surface, distance_m });
  }

  const rows = [];
  for (const j of jpRows) {
    const key = `${j.on_date}|${j.venue_slug}|${j.distance_m}`;
    let name_en;
    let slug;
    let pending_grade = '';

    if (j.obstacle === 'true') {
      name_en = JUMP_MANUAL_EN[key];
      if (!name_en) throw new Error(`Missing jump race EN mapping for ${key}`);
      slug = toSlug(name_en);
    } else {
      const en = enByKey.get(key);
      if (!en) throw new Error(`Missing EN match for JRA graded race ${key} (${j.name_ja})`);
      if (en.grade !== j.grade || en.surface !== j.surface) {
        throw new Error(`JP/EN mismatch at ${key}`);
      }
      const ov = FLAT_EN_OVERRIDES[key];
      if (ov) {
        name_en = ov.name_en;
        slug = ov.slug;
        pending_grade = ov.pending_grade ?? '';
      } else {
        name_en = toTitleCase(en.name_en);
        slug = toSlug(name_en.replace(/\s*\(.*?\)\s*/g, ' ').trim());
      }
    }

    rows.push({
      slug,
      name_en,
      name_ja: j.name_ja,
      venue_slug: j.venue_slug,
      on_date: j.on_date,
      date_status: 'confirmed',
      grade: j.grade,
      pending_grade,
      surface: j.surface,
      distance_m: j.distance_m,
      obstacle: j.obstacle,
      start_local: '',
      source_url: JRA_GRADED_SOURCE,
    });
  }

  writeCsv('data/seasons/2027/jra-graded.csv', RACE_HEADERS, rows);
  return rows;
}

// === 3. Build data/seasons/2027/jra-listed.csv (62) ===
function buildJraListed(jraCalendar) {
  const lines = fs.readFileSync(path.resolve('scripts/data/raw/jp/jra-listed-2027.txt'), 'utf8').split(/\r?\n/);
  const rows = [];
  const tentativeMeta = [];
  let ageGroup = '2yo';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.includes('リステッド格付申請中') || line.includes('ＧⅢ昇格申請中')) break;
    if (/^２\s+/.test(line.trim())) ageGroup = '2yo';
    else if (/^ジュニアカップ/.test(line.trim())) ageGroup = '3yo';
    else if (/^淀短距離ステークス/.test(line.trim())) ageGroup = '3up';

    const m = /^(.+?)\s+(札幌|函館|福島|新潟|東京|中山|中京|京都|阪神|小倉)\s+(\d{1,2})月(\d{1,2})日\s+\d+節\s+([\d,]+)\s+(芝|ダ)/.exec(
      line.trim(),
    );
    if (!m) continue;

    let nameField = m[1].trim().replace(/^(?:２|３|歳|（４）|以|上)\s+/, '').trim();
    if (nameField === '' || nameField === '（４）') {
      let nextIdx = i + 1;
      while (nextIdx < lines.length && lines[nextIdx].trim() === '') nextIdx++;
      const nextMatch = /^(?:歳\s+)?(\S+)$/.exec((lines[nextIdx] ?? '').trim());
      if (!nextMatch) throw new Error(`Unresolved wrapped Listed name at line ${i + 1}`);
      nameField = nextMatch[1];
    }

    const venue_slug = JRA_VENUE_JA_TO_SLUG[m[2]];
    const mm = String(Number(m[3])).padStart(2, '0');
    const dd = String(Number(m[4])).padStart(2, '0');
    const distance_m = m[5].replaceAll(',', '');
    const surface = m[6] === '芝' ? 'turf' : 'dirt';
    const name_en = LISTED_NAME_EN[nameField];
    if (!name_en) throw new Error(`Missing Listed EN mapping for ${nameField}`);

    const isSummerAutumn2026 = ageGroup === '2yo' || Number(m[3]) >= 6;
    const baseDate = isSummerAutumn2026 ? `2026-${mm}-${dd}` : `2027-${mm}-${dd}`;
    const on_date = isSummerAutumn2026
      ? projectTentativeDate(baseDate, { country: 'JP', venueDates: jraCalendar.venues[venue_slug] })
      : baseDate;
    const date_status = isSummerAutumn2026 ? 'tentative' : 'confirmed';
    const slug = toSlug(name_en);

    if (isSummerAutumn2026) {
      tentativeMeta.push({ slug, venue_slug, baseDate, on_date, delta: diffDays(baseDate, on_date) });
    }

    rows.push({
      slug,
      name_en,
      name_ja: nameField,
      venue_slug,
      on_date,
      date_status,
      grade: 'L',
      pending_grade: '',
      surface,
      distance_m,
      obstacle: 'false',
      start_local: '',
      source_url: JRA_LISTED_SOURCE,
    });
  }

  if (rows.length !== 62) throw new Error(`Expected 62 JRA listed races, got ${rows.length}`);
  rows.sort((a, b) => a.on_date.localeCompare(b.on_date) || a.slug.localeCompare(b.slug));
  writeCsv('data/seasons/2027/jra-listed.csv', RACE_HEADERS, rows);
  return { rows, tentativeMeta };
}

// === 4. Build data/seasons/2027/nar-dirt.csv (46) ===
function buildNarDirt() {
  const lines = fs.readFileSync(path.resolve('scripts/data/raw/jp/nar-kouryu-2027.txt'), 'utf8').split(/\r?\n/);
  const gradeMap = { Ⅰ: 'G1', Ⅱ: 'G2', Ⅲ: 'G3' };
  const rows = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const dm = /^(\d{1,2})月\s+(\d{1,2})日\s+[（(][^）)]+[）)]\s+(.+)$/.exec(line);
    if (!dm) continue;

    const rest = dm[3];
    let detailMatch = /^(\S+)(?:\s+[^ⅠⅡⅢ-]+?)?\s+(Ⅰ|Ⅱ|Ⅲ|-)\s+([\d,]+)m\s+(.+)$/.exec(rest);
    let nameJa;
    if (detailMatch) {
      nameJa = detailMatch[1].trim();
    } else {
      const namePart = /^(\S+)/.exec(rest)?.[1];
      let nextIdx = i + 1;
      while (nextIdx < lines.length && lines[nextIdx].trim() === '') nextIdx++;
      const wrapMatch = /^(Ⅰ|Ⅱ|Ⅲ|-)\s+([\d,]+)m\s+(.+)$/.exec((lines[nextIdx] ?? '').trim());
      if (!namePart || !wrapMatch) throw new Error(`Could not parse NAR row at line ${i + 1}: ${line}`);
      nameJa = namePart.trim();
      detailMatch = [wrapMatch[0], nameJa, wrapMatch[1], wrapMatch[2], wrapMatch[3]];
    }

    if (detailMatch[2] === '-') continue;
    const grade = gradeMap[detailMatch[2]];
    const distance_m = detailMatch[3].replaceAll(',', '');
    const venue_slug = NAR_VENUE_JA_TO_SLUG[detailMatch[4].replace(/\s+/g, '').trim()];
    const name_en = NAR_NAME_EN[nameJa];
    if (!venue_slug || !name_en) throw new Error(`Missing NAR mapping for ${nameJa} / ${detailMatch[4]}`);

    const on_date = `2027-${String(Number(dm[1])).padStart(2, '0')}-${String(Number(dm[2])).padStart(2, '0')}`;
    rows.push({
      slug: toSlug(name_en),
      name_en,
      name_ja: nameJa,
      venue_slug,
      on_date,
      date_status: 'confirmed',
      grade,
      pending_grade: '',
      surface: 'dirt',
      distance_m,
      obstacle: 'false',
      start_local: '',
      source_url: NAR_DIRT_SOURCE,
    });
  }

  rows.sort((a, b) => a.on_date.localeCompare(b.on_date) || a.slug.localeCompare(b.slug));
  writeCsv('data/seasons/2027/nar-dirt.csv', RACE_HEADERS, rows);
  return rows;
}

// === 5. Build data/seasons/2027/us-graded.csv (408) & us-listed.csv (208) ===
function buildUsRaces(reservedJpSlugs) {
  const agsc = JSON.parse(fs.readFileSync(path.resolve('scripts/data/raw/us/agsc-2027.json'), 'utf8'));
  const agscById = new Map(agsc.races.map((r) => [r.id, r]));
  const jaData = JSON.parse(fs.readFileSync(path.resolve('scripts/data/raw/us/us-ja-names.json'), 'utf8'));
  const meetsData = JSON.parse(fs.readFileSync(path.resolve('scripts/data/raw/us/us-meets-2027.json'), 'utf8'));

  const getFullYearWindows = (venueSlug) => {
    const t = meetsData.tracks[venueSlug];
    if (!t || !t.full_year) return null;
    return t.meets.map((m) => ({
      start: m.start,
      end: m.end,
      weekdays: m.weekdays.map((w) => (w === 7 ? 0 : w)),
    }));
  };

  const raceGroups = ['ny', 'ca', 'ky', 'south', 'east-midwest'];
  const allRaces = [];
  const outliers = [];

  for (const g of raceGroups) {
    const arr = JSON.parse(fs.readFileSync(path.resolve(`scripts/data/us/data/races-${g}.json`), 'utf8'));
    for (const r of arr) {
      if (!r || r.unresolved) continue;
      const base = agscById.get(r.agsc_id ?? r.id);
      if (!base) throw new Error(`Unknown agsc_id ${r.agsc_id ?? r.id} in ${g}`);

      const dateStatus = String(r.date_status ?? 'tentative').trim();
      let onDate = String(r.on_date ?? '').trim();
      if (dateStatus === 'tentative') {
        if (!r.date_2026) throw new Error(`Tentative race missing date_2026: ${r.name_en} (#${base.id})`);
        onDate = projectTentativeDate(r.date_2026, {
          country: 'US',
          meetWindows: getFullYearWindows(String(r.venue_slug).trim()),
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

      allRaces.push({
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
      });
    }
  }

  const slugCounts = new Map();
  for (const r of allRaces) slugCounts.set(r.slug_base, (slugCounts.get(r.slug_base) || 0) + 1);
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
    while (usedSlugs.has(slug)) slug = `${baseSlug}-${n++}`;
    usedSlugs.add(slug);
    r.slug = slug;
  }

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

const jraCalendar = JSON.parse(fs.readFileSync(path.resolve('scripts/data/raw/jp/jra-calendar-2027.json'), 'utf8'));
const venues = buildVenues();
const jraGraded = buildJraGraded();
const { rows: jraListed, tentativeMeta: jraTent } = buildJraListed(jraCalendar);
const narDirt = buildNarDirt();
const reservedJpSlugs = new Set([...jraGraded, ...jraListed, ...narDirt].map((r) => r.slug));
const { graded: usGraded, listed: usListed, outliers: usOutliers } = buildUsRaces(reservedJpSlugs);

const count = (rows, fn) => rows.reduce((acc, r) => ((acc[fn(r)] = (acc[fn(r)] || 0) + 1), acc), {});

console.log(`venues:     ${venues.length}`, count(venues, (v) => v.organiser));
console.log(`jra-graded: ${jraGraded.length}`, count(jraGraded, (r) => r.date_status));
console.log(`jra-listed: ${jraListed.length}`, count(jraListed, (r) => r.date_status));
console.log(`nar-dirt:   ${narDirt.length}`, count(narDirt, (r) => r.date_status));
console.log(`us-graded:  ${usGraded.length}`, count(usGraded, (r) => r.date_status), 'ja:', usGraded.filter((r) => r.name_ja).length, 'synth:', usGraded.filter((r) => r.surface === 'synthetic').length);
console.log(`us-listed:  ${usListed.length}`, count(usListed, (r) => r.date_status), 'ja:', usListed.filter((r) => r.name_ja).length, 'synth:', usListed.filter((r) => r.surface === 'synthetic').length);

const jraSnapped = jraTent.filter((t) => t.delta !== 364);
console.log(`JRA tentative snapped away from +364: ${jraSnapped.length}`);
for (const s of jraSnapped) console.log(`  JP SNAP: ${s.slug} (${s.venue_slug}) ${s.baseDate} -> ${s.on_date} (delta ${s.delta}d)`);
console.log(`US tentative outliers (|dev| > 7d): ${usOutliers.length}`);
for (const o of usOutliers) console.log(`  US OUTLIER: ${o.id} ${o.name} (${o.venue}) ${o.base} -> ${o.onDate} (dev ${o.dev}d)`);
