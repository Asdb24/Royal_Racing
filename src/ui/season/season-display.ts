import type { Locale } from '@/i18n/routing';

export type LocalGradeFamily = 'bg' | 'h' | 'm' | 's' | 'sp' | 'jusho' | 'other';

/**
 * Shows Japanese secondary names only for Japanese entries when reading in EN/VI.
 * Always passes through when reading in Japanese.
 */
export function resolveSecondaryJaName(
  nameJa: string | null | undefined,
  country: 'US' | 'JP',
  locale: Locale,
): string | null {
  const trimmed = nameJa?.trim() ?? '';
  if (!trimmed) return null;
  if (locale === 'ja' || country === 'JP') {
    return trimmed;
  }
  return null;
}

export function classifyLocalGrade(localGrade: string): LocalGradeFamily {
  const normalized = localGrade.trim();
  if (/^BG[1-3]$/i.test(normalized)) return 'bg';
  if (/^H[1-3]$/i.test(normalized)) return 'h';
  if (/^M[1-3]$/i.test(normalized)) return 'm';
  if (/^S(I|II|III)$/i.test(normalized)) return 's';
  if (/^SP(I|II)$/i.test(normalized)) return 'sp';
  if (/^重賞(I|II)?$/.test(normalized)) return 'jusho';
  return 'other';
}

export function isoDateInTimeZone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}
