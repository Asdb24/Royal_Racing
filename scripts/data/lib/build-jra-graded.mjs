// Builder for data/seasons/2027/jra-graded.csv (141).

import fs from 'node:fs';
import path from 'node:path';
import { toSlug } from './csv.mjs';
import { decodeHtmlEntities, RACE_HEADERS, toTitleCase, writeCsv } from './build-shared.mjs';
import {
  FLAT_EN_OVERRIDES,
  JRA_VENUE_EN_TO_SLUG,
  JRA_VENUE_JA_TO_SLUG,
  JUMP_MANUAL_EN,
} from './jp-mappings.mjs';
import { JRA_NAME_JA_OVERRIDES } from './jp-name-ja.mjs';

const JRA_GRADED_SOURCE = 'https://jra.jp/datafile/seiseki/replay/2027/jyusyo.html';

const MONTH_MAP = {
  Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06',
  Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12',
};

function parseJraJpGrade(raceTd) {
  const gradeMatch = /<span class="grade_icon([^"]*)">([\s\S]*?)<\/span>(?:<\/span>)?/.exec(raceTd);
  if (!gradeMatch) throw new Error(`Cannot parse JP grade from: ${raceTd}`);
  const gradeClasses = gradeMatch[1] ?? '';
  const gradeRaw = decodeHtmlEntities(gradeMatch[2].replace(/<[^>]+>/g, '')).replace(/\s+/g, '');

  if (gradeRaw === 'GI' || gradeRaw === 'J・GI' || /\bg1\b/.test(gradeClasses)) return 'G1';
  if (gradeRaw === 'GII' || gradeRaw === 'J・GII' || /\bg2\b/.test(gradeClasses)) return 'G2';
  if (gradeRaw === 'GIII' || gradeRaw === 'J・GIII' || /\bg3\b/.test(gradeClasses)) return 'G3';
  if (gradeRaw === 'L') return 'L';
  throw new Error(`Unknown JP grade icon text: ${gradeRaw}`);
}

function parseJraJpCourse(courseTd) {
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
  return { surface, obstacle, distance_m: distMatch[1].replaceAll(',', '') };
}

function parseJraJpRow(tr) {
  const dateTd = /<td class="date">([\s\S]*?)<\/td>/.exec(tr)?.[1];
  if (!dateTd) return null;
  const dm = /(\d{1,2})月(\d{1,2})日/.exec(dateTd);
  if (!dm) throw new Error(`Cannot parse JP date from: ${dateTd}`);
  const on_date = `2027-${dm[1].padStart(2, '0')}-${dm[2].padStart(2, '0')}`;

  const raceTd = /<td class="race">([\s\S]*?)<\/td>/.exec(tr)?.[1] ?? '';
  const grade = parseJraJpGrade(raceTd);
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
  const { surface, obstacle, distance_m } = parseJraJpCourse(courseTd);

  return { on_date, name_ja, venue_slug, grade, surface, distance_m, obstacle };
}

export function parseJraJpHtml(jpBuf) {
  const jpHtml = new TextDecoder('shift_jis').decode(jpBuf);
  if (jpHtml.includes('\uFFFD')) {
    throw new Error('Found U+FFFD replacement character decoding CP932 jra-jyusyo-2027.html');
  }

  const jpRows = [];
  for (const tr of (jpHtml.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) ?? []).slice(1)) {
    const row = parseJraJpRow(tr);
    if (row) jpRows.push(row);
  }
  return jpRows;
}

export function parseJraEnHtml(enHtml) {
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

    enByKey.set(`${on_date}|${venue_slug}|${distance_m}`, {
      on_date, name_en, venue_slug, grade, surface, distance_m,
    });
  }

  return enByKey;
}

function mergeJraGradedRow(j, enByKey) {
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

  return {
    slug,
    name_en,
    name_ja: JRA_NAME_JA_OVERRIDES[slug] ?? j.name_ja,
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
  };
}

export function buildJraGraded() {
  const jpBuf = fs.readFileSync(path.resolve('scripts/data/raw/jp/jra-jyusyo-2027.html'));
  const enHtml = fs.readFileSync(path.resolve('scripts/data/raw/jp/jra-en-graded-2027.html'), 'utf8');

  const jpRows = parseJraJpHtml(jpBuf);
  const enByKey = parseJraEnHtml(enHtml);
  const rows = jpRows.map((j) => mergeJraGradedRow(j, enByKey));

  writeCsv('data/seasons/2027/jra-graded.csv', RACE_HEADERS, rows);
  return rows;
}
