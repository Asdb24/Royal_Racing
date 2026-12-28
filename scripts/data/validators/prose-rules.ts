import type { ValidationContext } from './csv-reader.ts';
import { addError } from './csv-reader.ts';
export { URL_RE } from './source-url.ts';

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;
export const YEAR_RE = /^\d{4}$/;
export const INT_RE = /^\d+$/;
export const COUNTRIES = new Set(['US', 'JP']);

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const FORBIDDEN_DASH_RE = /[\u2014\u2013\u2015]|--/;
const JA_POLITE_END_RE = /(?:です|ます|ました|でした|ません|ませんでした|ましょう|でしょうか)$/;

interface PatternRule {
  label: string;
  re: RegExp;
}

const FORBIDDEN_EN: PatternRule[] = [
  { label: 'US Horse of the Year', re: /(?<![\p{L}\p{N}])U\.?S\.?\s+Horse\s+of\s+the\s+Year(?![\p{L}\p{N}])/iu },
  { label: 'enduring fixture', re: /(?<![\p{L}\p{N}])enduring\s+fixture(?![\p{L}\p{N}])/iu },
  { label: 'anchor racing culture', re: /(?<![\p{L}\p{N}])anchor\s+racing\s+culture(?![\p{L}\p{N}])/iu },
  { label: 'Ohi', re: /(?<![\p{L}\p{N}])Ohi(?![\p{L}\p{N}])/iu },
  { label: 'Mombetsu', re: /(?<![\p{L}\p{N}])Mombetsu(?![\p{L}\p{N}])/iu },
];

const FORBIDDEN_VI: PatternRule[] = [
  { label: 'kỵ sĩ', re: /(?<![\p{L}\p{N}])kỵ\s+sĩ(?![\p{L}\p{N}])/iu },
  { label: 'tay nài', re: /(?<![\p{L}\p{N}])tay\s+nài(?![\p{L}\p{N}])/iu },
  { label: 'nài thủ', re: /(?<![\p{L}\p{N}])nài\s+thủ(?![\p{L}\p{N}])/iu },
  { label: 'siêu ngựa', re: /(?<![\p{L}\p{N}])siêu\s+ngựa(?![\p{L}\p{N}])/iu },
  { label: 'lẫy lừng', re: /(?<![\p{L}\p{N}])lẫy\s+lừng(?![\p{L}\p{N}])/iu },
  { label: 'định mệnh', re: /(?<![\p{L}\p{N}])định\s+mệnh(?![\p{L}\p{N}])/iu },
  { label: 'Ohi', re: /(?<![\p{L}\p{N}])Ohi(?![\p{L}\p{N}])/iu },
  { label: 'Mombetsu', re: /(?<![\p{L}\p{N}])Mombetsu(?![\p{L}\p{N}])/iu },
  { label: 'Tam Vương ngựa cái', re: /(?<![\p{L}\p{N}])Tam\s+Vương\s+ngựa\s+cái(?![\p{L}\p{N}])/iu },
  { label: 'US Horse of the Year', re: /(?<![\p{L}\p{N}])U\.?S\.?\s+Horse\s+of\s+the\s+Year(?![\p{L}\p{N}])/iu },
];

const FORBIDDEN_VI_HORSE_PRONOUNS: PatternRule[] = [
  { label: 'cậu', re: /(?<![\p{L}\p{N}])cậu(?![\p{L}\p{N}])/iu },
  { label: 'cô (standalone, not "cô ngựa")', re: /(?<![\p{L}\p{N}])cô(?!\s+ngựa)(?![\p{L}\p{N}])/iu },
  { label: 'anh (lowercase)', re: /(?<![\p{L}\p{N}])anh(?![\p{L}\p{N}])/u },
];

const FORBIDDEN_JA: PatternRule[] = [
  { label: 'Ohi', re: /(?<![\p{L}\p{N}])Ohi(?![\p{L}\p{N}])/iu },
  { label: 'Mombetsu', re: /(?<![\p{L}\p{N}])Mombetsu(?![\p{L}\p{N}])/iu },
];

const READABILITY_EN: PatternRule[] = [
  { label: 'full-digit money >= 1M', re: /(?:¥|\$)\s*\d{1,3}(?:,\d{3}){2,}|\b\d{1,3}(?:[,.]\d{3}){2,}\s*(?:yen|yên|USD|dollars?)\b/i },
  { label: 'X-for-Y record jargon', re: /\b\d+-for-\d+\b/i },
  { label: 'betting handle jargon', re: /\b(?:wagering|betting|single-race|daily)\s+handle\b/i },
  { label: 'parimutuel jargon', re: /\bparimutuel\b/i },
  { label: '1/10 favorite jargon', re: /\b1\/10\s+favorite\b/i },
  { label: 'odds shorthand (e.g. 80-1)', re: /\b\d+-1\b/ },
  { label: 'late scratch jargon', re: /\blate\s+scratch\b/i },
];

const READABILITY_VI: PatternRule[] = [
  { label: 'full-digit money >= 1M', re: /(?:¥|\$)\s*\d{1,3}(?:,\d{3}){2,}|\b\d{1,3}(?:[,.]\d{3}){2,}\s*(?:yen|yên|USD|dollars?)\b/i },
  { label: 'parimutuel jargon', re: /\bparimutuel\b/i },
  { label: 'odds shorthand (e.g. tỷ lệ 80-1)', re: /\b(?:tỷ lệ|cửa dưới)\s+\d+-1\b/i },
];

const READABILITY_JA: PatternRule[] = [
  { label: 'full-digit money >= 1M', re: /\d{1,3}(?:,\d{3}){2,}円|\d+億[\d,]+万[\d,]+円/ },
];

export function isBool(value: string): boolean {
  return value === 'true' || value === 'false';
}

export function isValidDate(value: string): { year: number; valid: boolean } {
  const m = DATE_RE.exec(value);
  if (!m) return { year: NaN, valid: false };
  const year = Number.parseInt(m[1]!, 10);
  const month = Number.parseInt(m[2]!, 10);
  const day = Number.parseInt(m[3]!, 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return { year, valid: false };
  const dt = new Date(Date.UTC(year, month - 1, day));
  const ok =
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day;
  return { year, valid: ok };
}

function splitSentencesStrict(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  return trimmed.split(/[.!?]+(?:\s+|$)/).map((p) => p.trim()).filter((p) => p.length > 0);
}

function splitSentencesSmart(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const protectedText = trimmed.replace(
    /\b(?:Mr|Mrs|Ms|Dr|St|Jr|Sr|vs|No|U\.S|Inc|Ltd|Corp)\./g,
    (m) => m.replaceAll('.', '\u2024'),
  );
  return protectedText
    .split(/[.!?]+(?:\s+|$)/)
    .map((p) => p.trim().replaceAll('\u2024', '.'))
    .filter((p) => p.length > 0);
}

function countWords(sentence: string): number {
  return sentence.trim().split(/\s+/).filter(Boolean).length;
}

export function checkTextRules(
  ctx: ValidationContext,
  file: string,
  line: number,
  col: string,
  text: string,
  lang: 'en' | 'ja' | 'vi',
  checkHorsePronouns = false,
  checkReadability = true,
): void {
  if (FORBIDDEN_DASH_RE.test(text)) {
    addError(ctx, file, line, `${col} contains forbidden dash (em-dash/en-dash/--).`);
  }
  const glossary = lang === 'en' ? FORBIDDEN_EN : lang === 'vi' ? FORBIDDEN_VI : FORBIDDEN_JA;
  for (const r of glossary) {
    if (r.re.test(text)) addError(ctx, file, line, `${col} contains forbidden term "${r.label}".`);
  }
  if (checkReadability) {
    const readability = lang === 'en' ? READABILITY_EN : lang === 'vi' ? READABILITY_VI : READABILITY_JA;
    for (const r of readability) {
      if (r.re.test(text)) addError(ctx, file, line, `${col} contains unreadable number/jargon "${r.label}".`);
    }
  }
  if (lang === 'vi' && checkHorsePronouns) {
    for (const r of FORBIDDEN_VI_HORSE_PRONOUNS) {
      if (r.re.test(text)) addError(ctx, file, line, `${col} contains forbidden horse pronoun "${r.label}".`);
    }
  }
}

export function checkLatinProse(
  ctx: ValidationContext,
  file: string,
  line: number,
  col: string,
  text: string,
  minSentences: number,
  maxSentences: number,
  maxWordsPerSentence: number,
): void {
  const strict = splitSentencesStrict(text);
  const smart = splitSentencesSmart(text);
  if (smart.length < minSentences || smart.length > maxSentences) {
    addError(ctx, file, line, `${col} has ${smart.length} sentence(s) (must be ${minSentences}-${maxSentences}).`);
  } else if (strict.length !== smart.length) {
    addError(ctx, file, line, `${col} has ambiguous period abbreviations (strict=${strict.length}, smart=${smart.length}).`);
  }
  for (let i = 0; i < smart.length; i++) {
    const wc = countWords(smart[i]!);
    if (wc >= maxWordsPerSentence) {
      addError(
        ctx,
        file,
        line,
        `${col} sentence ${i + 1} has ${wc} words (must be < ${maxWordsPerSentence}): "${smart[i]!.slice(0, 60)}..."`,
      );
    }
  }
}

export function checkJaProse(
  ctx: ValidationContext,
  file: string,
  line: number,
  col: string,
  text: string,
  minSentences: number,
  maxSentences: number,
  maxTotalChars?: number,
): void {
  const trimmed = text.trim();
  if (!trimmed.endsWith('。')) addError(ctx, file, line, `${col} must end with "。".`);
  const sents = trimmed.split('。').map((s) => s.trim()).filter((s) => s.length > 0);
  if (sents.length < minSentences || sents.length > maxSentences) {
    addError(ctx, file, line, `${col} has ${sents.length} sentence(s) (must be ${minSentences}-${maxSentences}).`);
  }
  for (let i = 0; i < sents.length; i++) {
    if (!JA_POLITE_END_RE.test(sents[i]!)) {
      addError(ctx, file, line, `${col} sentence ${i + 1} must end in polite です・ます form: "${sents[i]!}"`);
    }
  }
  if (maxTotalChars !== undefined && trimmed.length > maxTotalChars) {
    addError(ctx, file, line, `${col} length ${trimmed.length} chars exceeds max ${maxTotalChars}.`);
  }
}
