// Builder for data/seasons/2027/nar-dirt.csv (46).

import fs from 'node:fs';
import path from 'node:path';
import { toSlug } from './csv.mjs';
import { RACE_HEADERS, writeCsv } from './build-shared.mjs';
import { NAR_NAME_EN, NAR_VENUE_JA_TO_SLUG } from './jp-mappings.mjs';

const NAR_DIRT_SOURCE = 'https://www.jra.go.jp/keiba/program/2027/pdf/bangumi/kouryu.pdf';
const GRADE_MAP = { Ⅰ: 'G1', Ⅱ: 'G2', Ⅲ: 'G3', '-': 'L' };

export function parseNarRow(lines, i) {
  const line = lines[i].trim();
  const dm = /^(\d{1,2})月\s+(\d{1,2})日\s+[（(][^）)]+[）)]\s+(.+)$/.exec(line);
  if (!dm) return null;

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

  nameJa = nameJa.replace(/（ＪＲＡオープン交流競走）$/, '');
  const grade = GRADE_MAP[detailMatch[2]];
  const distance_m = detailMatch[3].replaceAll(',', '');
  const venue_slug = NAR_VENUE_JA_TO_SLUG[detailMatch[4].replace(/\s+/g, '').trim()];
  const name_en = NAR_NAME_EN[nameJa];
  if (!venue_slug || !name_en) throw new Error(`Missing NAR mapping for ${nameJa} / ${detailMatch[4]}`);

  const on_date = `2027-${String(Number(dm[1])).padStart(2, '0')}-${String(Number(dm[2])).padStart(2, '0')}`;
  return {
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
  };
}

export function buildNarDirt() {
  const lines = fs.readFileSync(path.resolve('scripts/data/raw/jp/nar-kouryu-2027.txt'), 'utf8').split(/\r?\n/);
  const rows = [];

  for (let i = 0; i < lines.length; i++) {
    const row = parseNarRow(lines, i);
    if (row) rows.push(row);
  }

  rows.sort((a, b) => a.on_date.localeCompare(b.on_date) || a.slug.localeCompare(b.slug));
  writeCsv('data/seasons/2027/nar-dirt.csv', RACE_HEADERS, rows);
  return rows;
}
