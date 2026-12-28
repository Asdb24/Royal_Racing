import type { Locale } from '@/i18n/routing';

export interface HorseNameInput {
  country: string;
  nameJa?: string | null;
}

export function resolveHorseNameJa(horse: HorseNameInput, locale: Locale): string | null {
  const ja = horse.nameJa?.trim() || null;
  if (locale === 'ja') return ja;
  return horse.country === 'JP' ? ja : null;
}
