import enMessages from '../../../messages/en/seats.json';
import jaMessages from '../../../messages/ja/seats.json';
import viMessages from '../../../messages/vi/seats.json';
import type { SeatLocale } from './types';

export type FullSeatMessages = typeof enMessages.seats;

export type SeatLabels = Pick<
  FullSeatMessages,
  'map' | 'legend' | 'states' | 'seatTypes' | 'list' | 'view' | 'countdown' | 'standPicker' | 'alerts'
>;

const LABEL_MAP: Record<SeatLocale, FullSeatMessages> = {
  en: enMessages.seats,
  ja: jaMessages.seats,
  vi: viMessages.seats,
};

export function getSeatLabels(locale: SeatLocale): FullSeatMessages {
  return LABEL_MAP[locale] ?? enMessages.seats;
}

export function formatLabel(
  template: string,
  params: Record<string, string | number>,
): string {
  const pluralExpanded = template.replace(
    /\{([a-zA-Z0-9_]+),\s*plural,\s*one\s*\{((?:[^{}]|\{[^{}]*\})+)\}\s*other\s*\{((?:[^{}]|\{[^{}]*\})+)\}\}/g,
    (match, token: string, one: string, other: string) => {
      const value = params[token];
      if (value === undefined) return match;
      return (Number(value) === 1 ? one : other).replace(/#/g, String(value));
    },
  );
  return pluralExpanded.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, token: string) => {
    const value = params[token];
    return value === undefined ? match : String(value);
  });
}
