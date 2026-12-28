// Builder for data/seasons/2027/jra-listed.csv (62).

import fs from 'node:fs';
import path from 'node:path';
import { toSlug } from './csv.mjs';
import { diffDays, projectTentativeDate } from './tentative-date.mjs';
import { RACE_HEADERS, writeCsv } from './build-shared.mjs';
import { JRA_VENUE_JA_TO_SLUG, LISTED_NAME_EN } from './jp-mappings.mjs';

const JRA_LISTED_SOURCE = 'https://www.jra.go.jp/keiba/program/2027/pdf/listed.pdf';
const LISTED_ROW_RE = /^(.+?)\s+(札幌|函館|福島|新潟|東京|中山|中京|京都|阪神|小倉)\s+(\d{1,2})月(\d{1,2})日\s+\d+節\s+([\d,]+)\s+(芝|ダ)/;

export function parseListedRow(lines, i, ageGroup, jraCalendar) {
  const m = LISTED_ROW_RE.exec(lines[i].trim());
  if (!m) return null;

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

  const tentative = isSummerAutumn2026
    ? { slug, venue_slug, baseDate, on_date, delta: diffDays(baseDate, on_date) }
    : null;

  const row = {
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
  };

  return { row, tentative };
}

export function buildJraListed(jraCalendar) {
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

    const parsed = parseListedRow(lines, i, ageGroup, jraCalendar);
    if (!parsed) continue;
    if (parsed.tentative) tentativeMeta.push(parsed.tentative);
    rows.push(parsed.row);
  }

  if (rows.length !== 62) throw new Error(`Expected 62 JRA listed races, got ${rows.length}`);
  rows.sort((a, b) => a.on_date.localeCompare(b.on_date) || a.slug.localeCompare(b.slug));
  writeCsv('data/seasons/2027/jra-listed.csv', RACE_HEADERS, rows);
  return { rows, tentativeMeta };
}
