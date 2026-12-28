import { normalizeSearchText } from '@/db/text';

/**
 * Converts full-width ASCII letters and digits (U+FF10..U+FF19, U+FF21..U+FF3A,
 * U+FF41..U+FF5A) to half-width equivalents while preserving Japanese punctuation
 * such as full-width parentheses （）.
 */
export function normalizeFullWidthAlnum(value: string): string {
  return value.replace(/[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
  );
}

const TRAILING_ABBREVIATIONS: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?<![A-Za-z])JCC$/, 'ジョッキークラブカップ'],
  [/(?<![A-Za-z])S$/, 'ステークス'],
  [/(?<![A-Za-z])C$/, 'カップ'],
  [/(?<![A-Za-z])H$/, 'ハンデキャップ'],
  [/(?<![A-Za-z])T$/, 'トロフィー'],
  [/(?<![A-Za-z])F$/, 'フィリーズ'],
];

/**
 * Normalizes a Japanese race name for display on the web:
 * 1. Applies NFKC and collapses whitespace so imported data matches search queries.
 * 2. Strips the sponsor prefix from Paradise Stakes.
 * 3. Expands trailing JRA race-type abbreviations without touching embedded acronyms.
 */
export function normalizeJapaneseRaceName(value: string): string {
  let out = normalizeSearchText(value);
  out = out.replace(/^ウッドバイン競馬場賞(?=パラダイスステークス$)/, '');
  for (const [pattern, replacement] of TRAILING_ABBREVIATIONS) {
    if (pattern.test(out)) {
      out = out.replace(pattern, replacement);
      break;
    }
  }
  return out;
}
