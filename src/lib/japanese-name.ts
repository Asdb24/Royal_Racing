import type { Locale } from '@/i18n/routing';

/** The Japanese name to print beside the main one: always in Japanese, otherwise only for Japanese entries. */
export function japaneseNameFor(
  nameJa: string | null | undefined,
  country: string,
  locale: Locale,
): string | null {
  const trimmed = nameJa?.trim() || null;
  return locale === 'ja' || country === 'JP' ? trimmed : null;
}
