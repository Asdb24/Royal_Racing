import enLabels from './labels/en.json';
import jaLabels from './labels/ja.json';
import viLabels from './labels/vi.json';
import type { SeatLocale } from './types';

export type SeatLabels = typeof enLabels;

const LABEL_MAP: Record<SeatLocale, SeatLabels> = {
  en: enLabels,
  ja: jaLabels,
  vi: viLabels,
};

export function getSeatLabels(locale: SeatLocale): SeatLabels {
  return LABEL_MAP[locale] ?? enLabels;
}

export function formatLabel(
  template: string,
  params: Record<string, string | number>,
): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, token: string) => {
    const value = params[token];
    return value === undefined ? match : String(value);
  });
}
