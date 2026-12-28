const DIVISION_WORDS = new Set([
  'stakes', 's', '2', '3', 'year', 'old', 'yo', '2yo', '3yo', '2yos', '3yos',
  'colt', 'colts', 'gelding', 'geldings', 'filly', 'fillies', 'open', 'mare',
  'mares', 'pace', 'pacing', 'trot', 'trotting', 'final', 'finals', 'series',
  'championship', 'championships', 'and', 'for', 'the', 'of',
]);

const GENERIC_CORES = new Set([
  'cup', 'pace', 'trot', 'memorial', 'classic', 'derby', 'oaks', 'stakes',
  'final', 'finals', 'championship', 'championships', 'open', 'series',
]);

const RUBY_RE = /[（(][ぁ-んァ-ヶー]+[）)]/g;

export function normalizeJa(text) {
  return text.normalize('NFKC').replaceAll(RUBY_RE, '');
}

export function compactJa(text) {
  return normalizeJa(text).replaceAll(/[\s・･‐‑–—\-.,、。()（）[\]【】「」『』]/g, '');
}

export function normalizeEn(text) {
  return text
    .normalize('NFKD')
    .replaceAll(/[\u0300-\u036f]/g, '')
    .replaceAll(/['’‘`"“”]/g, '')
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function stripStakesToken(norm) {
  return norm.replace(/\b(?:stakes|s)\b/g, ' ').replaceAll(/\s+/g, ' ').trim();
}

function escapeRe(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildSpacedJaPattern(text) {
  return [...text].map(escapeRe).join('[\\s・･\\-]*');
}

function matchLineSegment(line, text) {
  const re = new RegExp(`(?:^|[\\s|])(${buildSpacedJaPattern(text)})(?=$|[\\s|])`, 'g');
  const hits = [];
  let m;
  while ((m = re.exec(line)) !== null) {
    const start = m.index + m[0].indexOf(m[1]);
    hits.push({ start, end: start + m[1].length });
    if (re.lastIndex === m.index) re.lastIndex++;
  }
  return hits;
}

export function findWrappedJaLineHits(needle, nfkcBody) {
  const target = compactJa(needle);
  if (target.length < 4) return [];

  const lines = nfkcBody.split('\n');
  const starts = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }

  const hits = [];
  const seen = new Set();
  for (let split = 2; split <= target.length - 2; split++) {
    const head = target.slice(0, split);
    const tail = target.slice(split);
    for (let i = 0; i < lines.length; i++) {
      const hMatches = matchLineSegment(lines[i], head);
      if (hMatches.length === 0) continue;
      for (const gap of [1, 2]) {
        const j = i + gap;
        if (j >= lines.length) continue;
        if (gap === 2 && !/(?:第\d+回|\d{1,2}\.\d{1,2}|\d)/.test(lines[i + 1])) continue;
        const tMatches = matchLineSegment(lines[j], tail);
        for (const h of hMatches) {
          for (const t of tMatches) {
            if (Math.abs(h.start - t.start) > 4) continue;
            const spanStart = starts[i] + h.start;
            const spanEnd = starts[j] + t.end;
            const key = `${spanStart}:${spanEnd}`;
            if (!seen.has(key)) {
              seen.add(key);
              hits.push({ start: spanStart, end: spanEnd });
            }
          }
        }
      }
    }
  }
  return hits;
}

export function findJaPositions(needle, haystack) {
  const chars = [...compactJa(needle)];
  if (chars.length === 0) return [];
  const pattern = chars.map(escapeRe).join('[\\s・･\\-]*');
  const re = new RegExp(pattern, 'g');
  const hits = [];
  let m;
  while ((m = re.exec(haystack)) !== null) {
    hits.push({ start: m.index, end: m.index + m[0].length });
    if (re.lastIndex === m.index) re.lastIndex++;
  }
  if (hits.length > 0) return hits;
  return findWrappedJaLineHits(needle, haystack);
}

export function findEnPositions(needle, haystack) {
  const words = normalizeEn(needle).split(' ').filter(Boolean);
  if (words.length === 0) return [];
  const pattern = words.map(escapeRe).join('[^a-z0-9]+');
  const re = new RegExp(pattern, 'gi');
  const hits = [];
  let m;
  while ((m = re.exec(haystack)) !== null) {
    hits.push({ start: m.index, end: m.index + m[0].length });
    if (re.lastIndex === m.index) re.lastIndex++;
  }
  return hits;
}

function matchSpecialUsName(normEn, enText) {
  if (normEn.includes('haughton memorial')) {
    const first = normEn.startsWith('dorothy ') ? 'dorothy' : normEn.startsWith('william ') ? 'william' : '';
    if (!first) return false;
    const re = new RegExp(`(?:\\b${first}\\b[\\s\\S]{0,80}\\bhaughton memorials?\\b|\\bhaughton memorials?\\b[\\s\\S]{0,80}\\b${first}\\b)`);
    return re.test(enText);
  }
  if (normEn.startsWith('matron ')) {
    const age = normEn.includes('2 year old') ? '2yo' : normEn.includes('3 year old') ? '3yo' : '';
    return age !== '' && new RegExp(`\\bmatron\\b[\\s\\S]{0,40}\\b${age}s?\\b`).test(enText);
  }
  if (normEn.startsWith('new jersey sire stakes ')) {
    const age = normEn.includes('2 year old') ? '(?:2|two) year old' : '(?:3|three) year old';
    const gait = normEn.includes('pace') ? 'pac(?:e|ers)' : 'trot(?:ters)?';
    return new RegExp(`\\bnjss\\b[\\s\\S]{0,60}\\b${age}\\b[\\s\\S]{0,40}\\b${gait}\\b`).test(enText)
      || new RegExp(`\\bnjss\\b[\\s\\S]{0,40}\\bfinals?\\b[\\s\\S]{0,30}\\b${gait}\\b`).test(enText);
  }
  return null;
}

function extractCoreName(normEn) {
  const tokens = normEn.split(' ');
  const kept = [];
  for (const t of tokens) {
    if (DIVISION_WORDS.has(t)) break;
    kept.push(t);
  }
  const core = kept.join(' ').trim();
  if (core.length < 5 || GENERIC_CORES.has(core)) return '';
  return core;
}

export function nameMatchesInSource(row, source) {
  const ja = (row.name_ja ?? '').trim();
  if (ja) {
    if (source.compactJa.includes(compactJa(ja))) return true;
    if (findWrappedJaLineHits(ja, source.nfkcBody).length > 0) return true;
  }

  const en = (row.name_en ?? '').trim();
  if (!en) return false;
  const normEn = normalizeEn(en);
  if (source.enNorm.includes(normEn)) return true;

  const noStakes = stripStakesToken(normEn);
  if (noStakes.length >= 5 && source.enNoStakes.includes(noStakes)) return true;

  const special = matchSpecialUsName(normEn, source.enNorm);
  if (special !== null) return special;

  if (normEn.includes('fanduel championships')) {
    return source.enNorm.includes('fanduel championships');
  }
  if (normEn.includes('graduate series')) {
    return /\bgraduate\s+(?:series|finals?)\b/.test(source.enNorm);
  }
  const core = extractCoreName(normEn);
  return core !== '' && source.enNorm.includes(core);
}
