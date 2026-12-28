export const A4_PAGE = {
  width: 595.28,
  height: 841.89,
  margin: 44,
  contentWidth: 507.28,
} as const;

export const INVOICE_PALETTE = {
  paper: '#FAFAF7',
  surface: '#FFFFFF',
  mist: '#EFF2EC',
  turf: '#14553A',
  ink: '#0D3323',
  muted: '#3F5249',
  field: '#6F8077',
  rule: '#D8DED8',
  finish: '#9E1B1E',
} as const;

export type TextMeasurer = (text: string, fontSize: number, bold?: boolean) => number;
export type GlyphChecker = (codePoint: number) => boolean;

const MISSING_GLYPH = '□';

function isEmojiJoinOrModifier(cp: number): boolean {
  return (
    cp === 0x200d ||
    cp === 0xfe0e ||
    cp === 0xfe0f ||
    (cp >= 0x1f3fb && cp <= 0x1f3ff)
  );
}

export function sanitizePdfText(text: string, hasGlyph?: GlyphChecker): string {
  const normalized = text
    .normalize('NFC')
    .replace(/\r\n|\r|\n|\t|\u0085|\u2028|\u2029/g, ' ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '');
  if (!hasGlyph) return normalized;
  let out = '';
  for (const ch of normalized) {
    const cp = ch.codePointAt(0);
    if (cp === undefined || isEmojiJoinOrModifier(cp)) continue;
    out += hasGlyph(cp) ? ch : MISSING_GLYPH;
  }
  return out;
}

const NO_LINE_START = new Set(['。', '、', '．', '，', '）', '」', '』', '】', '・', '!', '?', '.', ',', ':', ';']);

function splitLongToken(
  token: string,
  maxWidth: number,
  measureWidth: (s: string) => number,
): string[] {
  const parts: string[] = [];
  let current = '';
  for (const ch of token) {
    const candidate = current + ch;
    if (measureWidth(candidate) > maxWidth && current.length > 0) {
      if (NO_LINE_START.has(ch) && current.length > 1) {
        const chars = Array.from(current);
        const carry = chars.pop()!;
        parts.push(chars.join(''));
        current = carry + ch;
      } else {
        parts.push(current);
        current = ch;
      }
    } else {
      current = candidate;
    }
  }
  if (current.length > 0) parts.push(current);
  return parts;
}

export function wrapLines(
  text: string,
  maxWidth: number,
  measureWidth: (s: string) => number,
): string[] {
  if (text.length === 0) return [];
  if (measureWidth(text) <= maxWidth) return [text];

  const words = text.split(/\s+/).filter((w) => w.length > 0);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current.length === 0 ? word : `${current} ${word}`;
    if (measureWidth(candidate) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current.length > 0) {
      lines.push(current);
      current = '';
    }
    if (measureWidth(word) <= maxWidth) {
      current = word;
    } else {
      const split = splitLongToken(word, maxWidth, measureWidth);
      const last = split.pop();
      lines.push(...split);
      current = last ?? '';
    }
  }
  if (current.length > 0) lines.push(current);
  return lines;
}

export function formatShortVerifyUrl(
  verifyUrl: string,
  maxWidth: number,
  measureWidth: (s: string) => number,
): string {
  const clean = verifyUrl.replace(/^https?:\/\//i, '');
  if (measureWidth(clean) <= maxWidth) return clean;
  const ellipsis = '...';
  if (measureWidth(ellipsis) > maxWidth) return '';
  let tailLen = Math.min(10, Math.floor(clean.length / 4));
  let headLen = clean.length - tailLen - 1;
  while (headLen > 4) {
    const candidate = `${clean.slice(0, headLen)}${ellipsis}${tailLen > 0 ? clean.slice(-tailLen) : ''}`;
    if (measureWidth(candidate) <= maxWidth) return candidate;
    if (headLen > 18 || tailLen <= 4) {
      headLen -= 1;
    } else {
      tailLen -= 1;
    }
  }
  let fallback = clean.slice(0, headLen);
  while (fallback.length > 0 && measureWidth(`${fallback}${ellipsis}`) > maxWidth) {
    fallback = fallback.slice(0, -1);
  }
  return `${fallback}${ellipsis}`;
}
