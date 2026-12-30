export type SeatLocale = 'en' | 'ja' | 'vi';

export type SeatType = 'standard' | 'wheelchair' | 'companion';

export type SeatState = 'free' | 'held' | 'sold' | 'mine' | 'waitlist_held';

export type StandCode = 'bend' | 'main' | 'finish' | 'standing';

export type StandKind = 'reserved' | 'general';

export type TrackSurface = 'dirt' | 'turf';

export type TrackDirection = 'left' | 'right' | 'straight';

export type TrackDiscipline = 'gallop' | 'harness' | 'banei';

export type CurrencyCode = 'USD' | 'JPY';

export type SeatBlock = 1 | 2 | 3 | 4;

export interface SeatItem {
  id: number | string;
  row: string;
  number: number;
  block: SeatBlock;
  type: SeatType;
  state: SeatState;
}

export interface SeatFocusTarget {
  id?: number | string;
  row: string;
  number: number;
}

export interface StandSummary {
  code: StandCode;
  kind: StandKind;
  name: string;
  description: string;
  priceMinor: number;
  currency: CurrencyCode;
  covered: boolean;
  viewLabel: string;
  freeCount: number;
  wheelchairFreeCount: number;
  waitlistCount?: number;
  hasWaitlist?: boolean;
}
