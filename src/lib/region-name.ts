import type { Locale } from '@/i18n/routing';

/**
 * Temporary pass-through for region/state/prefecture names.
 * Replace the body with the catalog group's localized region lookup table when merged.
 */
export function regionName(region: string, locale: Locale): string {
  void locale;
  return region;
}
