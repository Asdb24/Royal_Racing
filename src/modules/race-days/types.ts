import { sql } from 'drizzle-orm';
import { races, stands } from '@/db/schema';
import type { Country, Discipline, Grade, Surface } from './filters';

export interface RaceListItem {
  id: number;
  slug: string;
  nameEn: string;
  nameJa: string | null;
  season: number;
  raceDaySlug: string;
  venueSlug: string;
  venueNameEn: string;
  venueNameJa: string | null;
  country: Country;
  region: string;
  timezone: string;
  onDate: string;
  startsAt: Date | null;
  dateStatus: 'confirmed' | 'tentative';
  raceDayDateStatus: 'confirmed' | 'tentative';
  status: 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled';
  grade: Grade | null;
  localGrade: string | null;
  discipline: Discipline;
  pendingGrade: 'G1' | 'G2' | 'G3' | null;
  surface: Surface;
  distanceM: number;
  obstacle: boolean;
}

export interface RaceListResult {
  items: RaceListItem[];
  total: number;
  page: number;
  pages: number;
}

export interface RaceDayStandPrice {
  standId: number;
  code: 'bend' | 'main' | 'finish' | 'standing';
  kind: 'reserved' | 'general';
  capacity: number;
  covered: boolean;
  trackView: string;
  priceMinor: number;
  currency: 'USD' | 'JPY';
}

export interface FeaturedRaceDay {
  raceSlug: string;
  raceNameEn: string;
  raceNameJa: string | null;
  grade: Grade | null;
  localGrade: string | null;
  discipline: Discipline;
  surface: Surface;
  distanceM: number;
  dateStatus: 'confirmed' | 'tentative';
  raceDaySlug: string;
  onDate: string;
  firstRaceAt: Date;
  timeEstimated: boolean;
  raceDayDateStatus: 'confirmed' | 'tentative';
  status: 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled';
  venue: {
    slug: string;
    nameEn: string;
    nameJa: string | null;
    country: Country;
    region: string;
    timezone: string;
    surface: Array<'dirt' | 'turf' | 'synthetic'>;
    direction: 'left' | 'right' | 'straight';
    status: 'active' | 'seasonal' | 'suspended' | 'closed';
  };
  stands: RaceDayStandPrice[];
}

export interface RaceDayDetail {
  id: number;
  slug: string;
  onDate: string;
  firstRaceAt: Date;
  timeEstimated: boolean;
  status: 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled';
  dateStatus: 'confirmed' | 'tentative';
  venue: {
    id: number;
    slug: string;
    nameEn: string;
    nameJa: string | null;
    country: Country;
    region: string;
    timezone: string;
    lat: number;
    lng: number;
    surface: Array<'dirt' | 'turf' | 'synthetic'>;
    direction: 'left' | 'right' | 'straight';
    discipline: 'gallop' | 'harness' | 'banei';
    organiser: 'JRA' | 'NAR' | 'US';
    status: 'active' | 'seasonal' | 'suspended' | 'closed';
    circumferenceM: number | null;
  };
  races: Array<{
    id: number;
    seriesId: number;
    slug: string;
    nameEn: string;
    nameJa: string | null;
    season: number;
    startsAt: Date | null;
    dateStatus: 'confirmed' | 'tentative';
    grade: Grade | null;
    localGrade: string | null;
    discipline: Discipline;
    pendingGrade: 'G1' | 'G2' | 'G3' | null;
    surface: Surface;
    distanceM: number;
    obstacle: boolean;
    sourceUrl: string;
  }>;
  stands: RaceDayStandPrice[];
}

export const gradeRankSql = sql`CASE ${races.grade} WHEN 'G1' THEN 1 WHEN 'G2' THEN 2 WHEN 'G3' THEN 3 WHEN 'L' THEN 4 ELSE 5 END`;
export const standOrderSql = sql`CASE ${stands.code} WHEN 'bend' THEN 1 WHEN 'main' THEN 2 WHEN 'finish' THEN 3 ELSE 4 END`;
