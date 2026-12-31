import type { CourseSurface } from '@/ui/course';
import type { DrawSilkPattern } from '@/race-sim/draw';
import type { RaceCountry, RaceSurface } from '@/race-sim';

export type StandCode = 'bend' | 'main' | 'finish' | 'standing';

export interface StageStandView {
  code: StandCode;
  href: string;
  label: string;
  detail: string;
  priceText: string | null;
}

export interface StageDayView {
  raceSlug: string;
  raceDaySlug: string;
  raceNameEn: string;
  raceNameJa: string | null;
  displayRaceName: string;
  racePrimaryLang: 'en' | 'ja';
  venueSlug: string;
  venueNameEn: string;
  venueNameJa: string | null;
  displayVenueName: string;
  venuePrimaryLang: 'en' | 'ja';
  country: RaceCountry;
  direction: 'left' | 'right';
  surface: RaceSurface;
  grade: 'G1' | 'G2' | 'G3' | 'L' | null;
  localGrade: string | null;
  dateText: string;
  timeLocal: string;
  timeViewer: string | null;
  distanceText: string;
  isTentative: boolean;
  isRaceTentative?: boolean;
  timeEstimated: boolean;
  fromPriceText: string | null;
  canSell?: boolean;
  stands: StageStandView[];
}

export interface StageRunnerView {
  slug: string;
  number: number;
  name: string;
  nameJa: string | null;
  displayName: string;
  primaryLang: 'en' | 'ja';
  active: boolean;
  coat: string;
  silkPattern: DrawSilkPattern;
  silkColorA: string;
  silkColorB: string;
}

export interface HomeHistoryEventView {
  id: number;
  year: number;
  title: string;
  summary: string;
  sourceUrl: string;
}

export interface HomeHistorySpotlightView {
  venueSlug: string;
  venueNameEn: string;
  venueNameJa: string | null;
  displayVenueName: string;
  venuePrimaryLang: 'en' | 'ja';
  sinceYear: number;
  surfaces: Array<'dirt' | 'turf' | 'synthetic'>;
  surfaceOrder?: readonly CourseSurface[];
  direction: 'left' | 'right' | 'straight';
  events: HomeHistoryEventView[];
}
