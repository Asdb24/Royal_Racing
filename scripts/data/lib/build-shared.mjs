// Shared CSV headers, text normalization, and file writing helpers for build.mjs.

import fs from 'node:fs';
import path from 'node:path';
import { stringifyCsv } from './csv.mjs';

export const VENUE_HEADERS = [
  'slug', 'name_en', 'name_ja', 'country', 'region', 'timezone',
  'lat', 'lng', 'surface', 'direction', 'discipline', 'organiser',
  'status', 'circumference_m', 'source_url',
];

export const RACE_HEADERS = [
  'slug', 'name_en', 'name_ja', 'venue_slug', 'on_date', 'date_status',
  'grade', 'pending_grade', 'surface', 'distance_m', 'obstacle',
  'start_local', 'source_url',
];

const ACRONYMS = new Set(['NHK', 'CBC', 'II', 'TV', 'R.C.', 'BSN', 'JBC', 'CO.', 'LTD.']);
const LOWER_WORDS = new Set(['of', 'the', 'and', 'in', 'for']);

export function toTitleCase(allCaps) {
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

export function decodeHtmlEntities(s) {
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

export function writeCsv(relPath, headers, rows) {
  const fullPath = path.resolve(relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, stringifyCsv(headers, rows), 'utf8');
}
