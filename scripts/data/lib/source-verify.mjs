import fs from 'node:fs';
import path from 'node:path';
import {
  compactJa,
  findEnPositions,
  findJaPositions,
  nameMatchesInSource,
  normalizeEn,
  normalizeJa,
  stripStakesToken,
} from './source-name-match.mjs';

export { nameMatchesInSource };

const MONTHS = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3,
  apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7,
  aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10,
  october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

const DATE_TOKEN_RE =
  /(?:(?<y1>202\d)[/-](?<m1>\d{1,2})[/-](?<d1>\d{1,2})(?!\d)|(?<y2>202\d)年\s*(?<m2>\d{1,2})\s*月\s*(?<d2>\d{1,2})\s*日|(?<!\d)(?<m3>\d{1,2})\s*月\s*(?<d3>\d{1,2})\s*日|(?<![\d/])(?<m4>\d{1,2})\/(?<d4>\d{1,2})(?=\s*[（(])|(?<![\d.])(?<m6>\d{1,2})\.(?<d6>\d{1,2})(?=\s+第\d+回)|(?<mon>jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(?<d5>\d{1,2})(?:\s*,?\s*(?<y5>202\d))?(?!\d))/gi;

function parseSourceFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  const lines = raw.split(/\r?\n/);
  const first = lines[0] ?? '';
  const m = /^SOURCE:\s*(\S+)/.exec(first);
  if (!m) return null;
  let bodyStart = 1;
  while (bodyStart < lines.length && /^(?:READ:|[\s]*$)/.test(lines[bodyStart] ?? '')) {
    bodyStart++;
  }
  const body = lines.slice(bodyStart).join('\n');
  const nfkcBody = normalizeJa(body);
  return {
    url: m[1].trim(),
    file: path.basename(filePath),
    rawBody: body,
    nfkcBody,
    compactJa: compactJa(body),
    enNorm: normalizeEn(body),
    enNoStakes: stripStakesToken(normalizeEn(body)),
    isFy2026: /(?:2026\s*年度|令和\s*8\s*(?:[(（]2026[)）]\s*)?年度)/.test(nfkcBody),
    is2027Doc: /(?:2027\s*年度|【2027年)/.test(nfkcBody),
  };
}

export function loadSourceIndex(sourceDir) {
  const index = new Map();
  for (const entry of fs.readdirSync(sourceDir)) {
    if (!entry.endsWith('.txt')) continue;
    const parsed = parseSourceFile(path.join(sourceDir, entry));
    if (parsed) index.set(parsed.url, parsed);
  }
  return index;
}

function parseDateTokens(segment, baseOffset) {
  const out = [];
  DATE_TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = DATE_TOKEN_RE.exec(segment)) !== null) {
    const g = m.groups;
    const raw = m[0];
    let month = 0;
    let day = 0;
    let year = null;
    if (g.y1) { year = Number(g.y1); month = Number(g.m1); day = Number(g.d1); }
    else if (g.y2) { year = Number(g.y2); month = Number(g.m2); day = Number(g.d2); }
    else if (g.m3) { month = Number(g.m3); day = Number(g.d3); }
    else if (g.m4) { month = Number(g.m4); day = Number(g.d4); }
    else if (g.m6) { month = Number(g.m6); day = Number(g.d6); }
    else if (g.mon) {
      month = MONTHS[g.mon.toLowerCase()] ?? 0;
      day = Number(g.d5);
      year = g.y5 ? Number(g.y5) : null;
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      out.push({ month, day, year, pos: baseOffset + m.index, end: baseOffset + m.index + raw.length });
    }
  }
  return out;
}

function resolveSectionYear(nfkcBody, pos, month, source) {
  const before = nfkcBody.slice(0, pos);
  const markerRe = /(?:(2027)\s*年(?:\s*度)?|(2026)\s*年度|令和\s*8\s*(?:[(（]2026[)）]\s*)?年度|(2026)\s*年|(2025)\s*年度)/g;
  let last = null;
  let m;
  while ((m = markerRe.exec(before)) !== null) {
    last = m[0];
  }
  if (last) {
    if (last.includes('2027')) return 2027;
    if (last.includes('2025')) return 2026;
    if (last.includes('年度') || last.includes('令和8')) return month <= 3 ? 2027 : 2026;
    return 2026;
  }
  if (source.is2027Doc) return 2027;
  if (source.isFy2026) return month <= 3 ? 2027 : 2026;
  return null;
}

function matchHasConfirmedDate(hit, targetM, targetD, source) {
  const body = source.nfkcBody;
  const winStart = Math.max(0, hit.start - 180);
  const winEnd = Math.min(body.length, hit.end + 140);
  const tokens = parseDateTokens(body.slice(winStart, winEnd), winStart);
  if (tokens.length === 0) return false;

  const enclosed = tokens.filter((t) => t.pos >= hit.start && t.end <= hit.end);
  const before = tokens.filter((t) => t.end <= hit.start);
  const after = tokens.filter((t) => t.pos >= hit.end);
  let chosen = null;
  if (enclosed.length > 0) {
    chosen = enclosed[0];
  } else if (before.length > 0 && after.length > 0) {
    const bLast = before[before.length - 1];
    const aFirst = after[0];
    const betweenBefore = body.slice(bLast.end, hit.start);
    const afterTitle = body.slice(hit.end, hit.end + 10);
    chosen = /詳しく見る/.test(betweenBefore) || /^\s*\(BG[123]\)/.test(afterTitle)
      ? aFirst
      : bLast;
  } else {
    chosen = before.length > 0 ? before[before.length - 1] : after[0];
  }

  const yr = chosen.year ?? resolveSectionYear(body, hit.start, chosen.month, source);
  return yr === 2027 && chosen.month === targetM && chosen.day === targetD;
}

export function confirmedDateMatchesInSource(row, source) {
  const m = /^2027-(\d{2})-(\d{2})$/.exec(row.on_date ?? '');
  if (!m) return false;
  const targetM = Number(m[1]);
  const targetD = Number(m[2]);

  const hits = [];
  if ((row.name_ja ?? '').trim()) hits.push(...findJaPositions(row.name_ja.trim(), source.nfkcBody));
  if (hits.length === 0 && (row.name_en ?? '').trim()) {
    hits.push(...findEnPositions(row.name_en.trim(), source.nfkcBody));
  }
  return hits.some((hit) => matchHasConfirmedDate(hit, targetM, targetD, source));
}

export function verifyRow(row, label, sourceIndex) {
  const errors = [];
  const slug = row.slug ?? '';
  const url = (row.source_url ?? '').trim();
  const source = sourceIndex.get(url);
  if (!source) {
    errors.push(`${label} (${slug}) [RULE1_URL]: source_url not found in source dir: ${url}`);
    return errors;
  }
  if (!nameMatchesInSource(row, source)) {
    errors.push(`${label} (${slug}) [RULE1_NAME]: neither "${row.name_en}" nor "${row.name_ja}" found in ${source.file}`);
    return errors;
  }
  if (row.date_status === 'confirmed' && !confirmedDateMatchesInSource(row, source)) {
    errors.push(`${label} (${slug}) [RULE2_CONFIRMED_DATE]: date ${row.on_date} not confirmed as 2027 in ${source.file}`);
  }
  return errors;
}
