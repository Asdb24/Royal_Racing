import fs from 'node:fs';
import path from 'node:path';
import { stringifyCsv, toSlug } from './csv.ts';

const HEADERS = [
  'slug',
  'name_en',
  'name_ja',
  'venue_slug',
  'on_date',
  'date_status',
  'grade',
  'pending_grade',
  'surface',
  'distance_m',
  'obstacle',
  'start_local',
  'source_url',
] as const;

const JP_SOURCE_URL = 'https://jra.jp/datafile/seiseki/replay/2027/jyusyo.html';
const EN_SOURCE_URL = 'https://japanracing.jp/en/racing/schedule/graded/list/2027.html';

const VENUE_JA_TO_SLUG: Record<string, string> = {
  札幌: 'sapporo',
  函館: 'hakodate',
  福島: 'fukushima',
  新潟: 'niigata',
  東京: 'tokyo',
  中山: 'nakayama',
  中京: 'chukyo',
  京都: 'kyoto',
  阪神: 'hanshin',
  小倉: 'kokura',
};

const VENUE_EN_TO_SLUG: Record<string, string> = {
  SAPPORO: 'sapporo',
  HAKODATE: 'hakodate',
  FUKUSHIMA: 'fukushima',
  NIIGATA: 'niigata',
  TOKYO: 'tokyo',
  NAKAYAMA: 'nakayama',
  CHUKYO: 'chukyo',
  KYOTO: 'kyoto',
  HANSHIN: 'hanshin',
  KOKURA: 'kokura',
};

const MONTH_MAP: Record<string, string> = {
  Jan: '01',
  Feb: '02',
  Mar: '03',
  Apr: '04',
  May: '05',
  Jun: '06',
  Jul: '07',
  Aug: '08',
  Sep: '09',
  Oct: '10',
  Nov: '11',
  Dec: '12',
};

/**
 * The 10 JRA jump races are present in jyusyo.html (JP) but absent from
 * japanracing.jp/en/racing/schedule/graded/list/2027.html (EN flat list).
 * Official JRA English names (Nakayama Grand Jump and Nakayama Daishogai
 * verified on japanracing.jp/en/horsemen/itn_jump_races/index.html;
 * standard JRA/Wikipedia names for the other 8).
 */
const JUMP_MANUAL_EN: Record<string, string> = {
  '2027-02-13|kokura|3390': 'Kokura Jump Stakes',
  '2027-03-13|hanshin|3900': 'Hanshin Spring Jump',
  '2027-04-17|nakayama|4260': 'Nakayama Grand Jump',
  '2027-05-15|kyoto|3170': 'Kyoto Jump Stakes',
  '2027-06-12|tokyo|3110': 'Tokyo Jump Stakes',
  '2027-07-03|fukushima|3350': 'Fukushima Jump Stakes',
  '2027-09-18|hanshin|3140': 'Hanshin Jump Stakes',
  '2027-10-09|tokyo|3110': 'Tokyo High-Jump',
  '2027-11-06|kyoto|3930': 'Kyoto High-Jump',
  '2027-12-25|nakayama|4100': 'Nakayama Daishogai',
};

/**
 * Official English name overrides for flat races where sponsor prefixes or
 * long parentheticals should be standardized cleanly.
 */
const FLAT_EN_OVERRIDES: Record<string, { name_en: string; slug: string; pending_grade?: string }> = {
  '2027-11-29|tokyo|1600': {
    name_en: 'Capital Stakes',
    slug: 'capital-stakes',
    pending_grade: 'G3',
  },
  '2027-05-30|tokyo|2400': {
    name_en: 'Tokyo Yushun (Japanese Derby)',
    slug: 'tokyo-yushun',
  },
  '2027-12-26|nakayama|2500': {
    name_en: 'Arima Kinen (The Grand Prix)',
    slug: 'arima-kinen',
  },
  '2027-01-04|nakayama|2000': {
    name_en: 'Nakayama Kimpai',
    slug: 'nakayama-kimpai',
  },
  '2027-01-04|kyoto|1600': {
    name_en: 'Kyoto Kimpai',
    slug: 'kyoto-kimpai',
  },
  '2027-01-11|kyoto|1600': {
    name_en: 'Shinzan Kinen',
    slug: 'shinzan-kinen',
  },
  '2027-02-13|tokyo|1600': {
    name_en: 'Queen Cup',
    slug: 'queen-cup',
  },
  '2027-02-14|tokyo|1800': {
    name_en: 'Kyodo News Hai (Tokinominoru Kinen)',
    slug: 'kyodo-news-hai',
  },
  '2027-05-02|kyoto|3200': {
    name_en: 'Tenno Sho (Spring)',
    slug: 'tenno-sho-spring',
  },
  '2027-10-31|tokyo|2000': {
    name_en: 'Tenno Sho (Autumn)',
    slug: 'tenno-sho-autumn',
  },
  '2027-02-28|hanshin|1600': {
    name_en: 'Tulip Sho',
    slug: 'tulip-sho',
  },
  '2027-03-06|hanshin|1400': {
    name_en: "Fillies' Revue",
    slug: 'fillies-revue',
  },
  '2027-03-07|nakayama|2000': {
    name_en: 'Yayoi Sho Deep Impact Kinen',
    slug: 'yayoi-sho',
  },
  '2027-03-08|nakayama|1800': {
    name_en: 'Nakayama Himba Stakes',
    slug: 'nakayama-himba-stakes',
  },
  '2027-03-14|nakayama|1800': {
    name_en: 'Spring Stakes',
    slug: 'spring-stakes',
  },
  '2027-03-14|chukyo|2000': {
    name_en: 'Kinko Sho',
    slug: 'kinko-sho',
  },
  '2027-03-20|chukyo|1400': {
    name_en: 'Falcon Stakes',
    slug: 'falcon-stakes',
  },
  '2027-04-03|hanshin|1600': {
    name_en: 'Churchill Downs Cup',
    slug: 'churchill-downs-cup',
  },
  '2027-04-10|nakayama|1600': {
    name_en: 'New Zealand Trophy',
    slug: 'new-zealand-trophy',
  },
  '2027-04-10|hanshin|1600': {
    name_en: 'Hanshin Himba Stakes',
    slug: 'hanshin-himba-stakes',
  },
  '2027-04-11|hanshin|1600': {
    name_en: 'Oka Sho (Japanese 1000 Guineas)',
    slug: 'oka-sho',
  },
  '2027-04-18|nakayama|2000': {
    name_en: 'Satsuki Sho (Japanese 2000 Guineas)',
    slug: 'satsuki-sho',
  },
  '2027-04-24|tokyo|2400': {
    name_en: 'Aoba Sho',
    slug: 'aoba-sho',
  },
  '2027-04-25|tokyo|2000': {
    name_en: 'Flora Stakes',
    slug: 'flora-stakes',
  },
  '2027-05-23|tokyo|2400': {
    name_en: 'Yushun Himba (Japanese Oaks)',
    slug: 'yushun-himba',
  },
  '2027-07-04|kokura|1200': {
    name_en: 'Kitakyushu Kinen',
    slug: 'kitakyushu-kinen',
  },
  '2027-07-18|sapporo|1800': {
    name_en: 'Queen Stakes',
    slug: 'queen-stakes',
  },
  '2027-09-05|nakayama|2000': {
    name_en: 'Shion Stakes',
    slug: 'shion-stakes',
  },
  '2027-09-05|hanshin|1200': {
    name_en: 'Centaur Stakes',
    slug: 'centaur-stakes',
  },
  '2027-09-12|nakayama|2200': {
    name_en: 'St. Lite Kinen',
    slug: 'st-lite-kinen',
  },
  '2027-09-12|hanshin|1800': {
    name_en: 'Rose Stakes',
    slug: 'rose-stakes',
  },
  '2027-09-19|nakayama|2200': {
    name_en: 'All Comers',
    slug: 'all-comers',
  },
  '2027-09-20|hanshin|2400': {
    name_en: 'Kobe Shimbun Hai',
    slug: 'kobe-shimbun-hai',
  },
  '2027-10-11|kyoto|1400': {
    name_en: 'Swan Stakes',
    slug: 'swan-stakes',
  },
  '2027-10-24|kyoto|3000': {
    name_en: 'Kikuka Sho (Japanese St. Leger)',
    slug: 'kikuka-sho',
  },
  '2027-10-30|kyoto|1400': {
    name_en: 'Fantasy Stakes',
    slug: 'fantasy-stakes',
  },
  '2027-11-13|kyoto|1600': {
    name_en: 'Daily Hai Nisai Stakes',
    slug: 'daily-hai-nisai-stakes',
  },
  '2027-11-20|tokyo|1800': {
    name_en: 'Tokyo Sports Hai Nisai Stakes',
    slug: 'tokyo-sports-hai-nisai-stakes',
  },
  '2027-11-27|kyoto|2000': {
    name_en: 'Radio Nikkei Hai Kyoto Nisai Stakes',
    slug: 'kyoto-nisai-stakes',
  },
  '2027-11-28|tokyo|2400': {
    name_en: 'Japan Cup',
    slug: 'japan-cup',
  },
  '2027-12-04|nakayama|3600': {
    name_en: 'Stayers Stakes',
    slug: 'stayers-stakes',
  },
};

const ACRONYMS = new Set(['NHK', 'CBC', 'II', 'TV', 'R.C.', 'BSN', 'JBC', 'CO.', 'LTD.']);
const LOWER_WORDS = new Set(['of', 'the', 'and', 'in', 'for']);

function toTitleCase(allCaps: string): string {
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

function decodeHtmlEntities(s: string): string {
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

interface JpRow {
  on_date: string;
  name_ja: string;
  venue_slug: string;
  grade: string;
  surface: string;
  distance_m: string;
  obstacle: string;
}

interface EnRow {
  on_date: string;
  name_en: string;
  venue_slug: string;
  grade: string;
  surface: string;
  distance_m: string;
}

function parseJpHtml(buffer: Buffer): JpRow[] {
  const html = new TextDecoder('shift_jis').decode(buffer);
  const fffd = (html.match(/\uFFFD/g) ?? []).length;
  if (fffd > 0) {
    throw new Error(`Found ${fffd} U+FFFD replacement characters decoding Shift_JIS/CP932`);
  }

  const trs = html.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) ?? [];
  const rows: JpRow[] = [];

  for (const tr of trs.slice(1)) {
    const dateTd = /<td class="date">([\s\S]*?)<\/td>/.exec(tr)?.[1];
    if (!dateTd) continue;
    const dm = /(\d{1,2})月(\d{1,2})日/.exec(dateTd);
    if (!dm) throw new Error(`Cannot parse JP date from: ${dateTd}`);
    const on_date = `2027-${dm[1]!.padStart(2, '0')}-${dm[2]!.padStart(2, '0')}`;

    const raceTd = /<td class="race">([\s\S]*?)<\/td>/.exec(tr)?.[1] ?? '';
    const gradeMatch = /<span class="grade_icon([^"]*)">([\s\S]*?)<\/span>(?:<\/span>)?/.exec(raceTd);
    if (!gradeMatch) throw new Error(`Cannot parse JP grade from: ${raceTd}`);
    const gradeClasses = gradeMatch[1] ?? '';
    const gradeRaw = decodeHtmlEntities(gradeMatch[2]!.replace(/<[^>]+>/g, '')).replace(/\s+/g, '');

    let grade: string;
    if (gradeRaw === 'GI' || gradeRaw === 'J・GI' || /\bg1\b/.test(gradeClasses)) grade = 'G1';
    else if (gradeRaw === 'GII' || gradeRaw === 'J・GII' || /\bg2\b/.test(gradeClasses)) grade = 'G2';
    else if (gradeRaw === 'GIII' || gradeRaw === 'J・GIII' || /\bg3\b/.test(gradeClasses)) grade = 'G3';
    else if (gradeRaw === 'L') grade = 'L';
    else throw new Error(`Unknown JP grade icon text: ${gradeRaw} in ${raceTd}`);

    const name_ja = decodeHtmlEntities(
      raceTd
        .replace(/<span class="grade_icon[^"]*">[\s\S]*?G&#854[456];<\/span>/, '')
        .replace(/<span class="grade_icon[^"]*">[\s\S]*?<\/span>/, '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<[^>]+>/g, '')
        .replace(/\s+/g, '')
        .trim(),
    );

    const venueJa = (/<td class="place">([\s\S]*?)<\/td>/.exec(tr)?.[1] ?? '')
      .replace(/<[^>]+>/g, '')
      .trim();
    const venue_slug = VENUE_JA_TO_SLUG[venueJa];
    if (!venue_slug) throw new Error(`Unknown JP venue: ${venueJa}`);

    const courseTd = /<td class="course">([\s\S]*?)<\/td>/.exec(tr)?.[1] ?? '';
    const surfaceJa = (/<span class="type">([\s\S]*?)<\/span>/.exec(courseTd)?.[1] ?? '').trim();
    let surface: string;
    let obstacle: string;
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
      throw new Error(`Unknown JP surface: ${surfaceJa} in ${courseTd}`);
    }

    const distMatch = /<\/span>([\d,]+)<span/.exec(courseTd);
    if (!distMatch) throw new Error(`Cannot parse JP distance from: ${courseTd}`);
    const distance_m = distMatch[1]!.replaceAll(',', '');

    rows.push({ on_date, name_ja, venue_slug, grade, surface, distance_m, obstacle });
  }

  return rows;
}

function parseEnHtml(html: string): EnRow[] {
  const trs = html.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) ?? [];
  const rows: EnRow[] = [];

  for (let i = 0; i < trs.length; i++) {
    const tr = trs[i]!;
    if (!tr.includes('tableScheduleWrap')) continue;
    const next = trs[i + 1] ?? '';
    const dateRaw = /<span class="textBold">([\s\S]*?)<\/span>/.exec(tr)?.[1]?.trim() ?? '';
    const dm = /^([A-Z][a-z]{2})\.?\s+(\d{1,2})$/.exec(dateRaw);
    if (!dm) throw new Error(`Cannot parse EN date: ${dateRaw}`);
    const month = MONTH_MAP[dm[1]!];
    if (!month) throw new Error(`Unknown EN month: ${dm[1]}`);
    const on_date = `2027-${month}-${dm[2]!.padStart(2, '0')}`;

    const name_en = decodeHtmlEntities(
      tr
        .replace(/<span class="textBold">[\s\S]*?<\/span>/, '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<[^>]+>/g, '')
        .replace(/\s+/g, ' ')
        .trim(),
    );

    const tds = [...next.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) =>
      m[1]!.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
    );
    if (tds.length < 3) throw new Error(`EN row missing detail cells for ${name_en}`);

    const grade = tds[0]!;
    const venue_slug = VENUE_EN_TO_SLUG[tds[1]!.toUpperCase()];
    if (!venue_slug) throw new Error(`Unknown EN venue: ${tds[1]}`);

    const dm2 = /^([\d,]+)\/(Turf|Dirt)$/i.exec(tds[2]!);
    if (!dm2) throw new Error(`Cannot parse EN distance/surface: ${tds[2]}`);
    const distance_m = dm2[1]!.replaceAll(',', '');
    const surface = dm2[2]!.toLowerCase();

    rows.push({ on_date, name_en, venue_slug, grade, surface, distance_m });
  }

  return rows;
}

const args = process.argv.slice(2);
const jpPath =
  args[0] ??
  'sources/jra-jyusyo-2027.html';
const enPath =
  args[1] ??
  'sources/jra-en-graded-2027.html';

const jpBuf = fs.readFileSync(jpPath);
const enHtml = fs.readFileSync(enPath, 'utf8');

const jpRows = parseJpHtml(jpBuf);
const enRows = parseEnHtml(enHtml);

console.log(`Parsed JP rows: ${jpRows.length}`);
console.log(`Parsed EN rows: ${enRows.length}`);

const enByKey = new Map<string, EnRow>();
for (const e of enRows) {
  const key = `${e.on_date}|${e.venue_slug}|${e.distance_m}`;
  if (enByKey.has(key)) throw new Error(`Duplicate EN key: ${key}`);
  enByKey.set(key, e);
}

const usedEnKeys = new Set<string>();
const unmatchedJp: JpRow[] = [];
const outputRows: Record<string, string>[] = [];

for (const j of jpRows) {
  const key = `${j.on_date}|${j.venue_slug}|${j.distance_m}`;
  const en = enByKey.get(key);
  let name_en: string;
  let slug: string;
  let pending_grade = '';

  if (j.obstacle === 'true') {
    const manual = JUMP_MANUAL_EN[key];
    if (!manual) {
      unmatchedJp.push(j);
      continue;
    }
    name_en = manual;
    slug = toSlug(manual);
  } else if (en) {
    usedEnKeys.add(key);
    if (en.grade !== j.grade) {
      throw new Error(`Grade mismatch at ${key}: JP=${j.grade} EN=${en.grade}`);
    }
    if (en.surface !== j.surface) {
      throw new Error(`Surface mismatch at ${key}: JP=${j.surface} EN=${en.surface}`);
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
  } else {
    unmatchedJp.push(j);
    continue;
  }

  outputRows.push({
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
    source_url: JP_SOURCE_URL,
  });
}

const unusedEn = enRows.filter((e) => !usedEnKeys.has(`${e.on_date}|${e.venue_slug}|${e.distance_m}`));

if (unmatchedJp.length > 0) {
  console.error('UNMATCHED JP ROWS:');
  for (const r of unmatchedJp) console.error(' ', r);
  process.exit(1);
}
if (unusedEn.length > 0) {
  console.error('UNUSED EN ROWS:');
  for (const r of unusedEn) console.error(' ', r);
  process.exit(1);
}

const outPath = path.resolve('data/seasons/2027/jra-graded.csv');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, stringifyCsv(HEADERS, outputRows), 'utf8');
console.log(`Wrote ${outputRows.length} rows to ${outPath} (from ${JP_SOURCE_URL} + ${EN_SOURCE_URL})`);

const breakdown: Record<string, number> = {};
for (const r of outputRows) {
  const k = `${r.obstacle === 'true' ? 'jump' : 'flat'}:${r.grade}`;
  breakdown[k] = (breakdown[k] ?? 0) + 1;
}
console.log('Breakdown:', breakdown);
