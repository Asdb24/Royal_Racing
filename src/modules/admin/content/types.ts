import type { z } from 'zod';
import type { FieldIssue, VenueTransitionIssue } from '@/importer/errors';
import { zodIssueToFieldIssue } from '@/importer/zod-issue-map';
import type { Country } from '../types';

export type VenueStatus = 'active' | 'seasonal' | 'suspended' | 'closed';
export type VenueDirection = 'left' | 'right' | 'straight';
export type VenueSurface = 'dirt' | 'turf' | 'synthetic';
export type VenueDiscipline = 'gallop' | 'harness' | 'banei';
export type VenueOrganiser = 'JRA' | 'NAR' | 'US';
export type EventKind = 'founding' | 'record' | 'victory' | 'shock' | 'building';
export type HorseSex = 'horse' | 'mare' | 'gelding';
export type SilkPattern = 'chevron' | 'hoop' | 'diamond' | 'spot';

export type ContentValidationFields = Record<string, FieldIssue>;

export type ContentMutationError<TCurrent> =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'DEMO_READ_ONLY'
  | 'NOT_FOUND'
  | 'DUPLICATE_SLUG'
  | 'DUPLICATE_EVENT'
  | { code: 'INVALID'; fields: ContentValidationFields }
  | { code: 'STALE'; current: TCurrent }
  | { code: 'TRANSITION_BLOCKED'; reasons: VenueTransitionIssue[] };

export interface AdminVenueRow {
  id: number;
  slug: string;
  nameEn: string;
  nameJa: string | null;
  country: Country;
  region: string;
  timezone: string;
  lat: number;
  lng: number;
  surface: VenueSurface[];
  direction: VenueDirection;
  disciplines: VenueDiscipline[];
  organiser: VenueOrganiser;
  status: VenueStatus;
  circumferenceM: number | null;
  sourceUrl: string;
  version: number;
  editedByAdminAt: Date | null;
}

export interface AdminVenueEventRow {
  id: number;
  venueId: number;
  venueSlug: string;
  year: number;
  onDate: string | null;
  kind: EventKind;
  titleEn: string;
  titleJa: string;
  titleVi: string;
  summaryEn: string;
  summaryJa: string;
  summaryVi: string;
  bodyEn: string;
  bodyJa: string;
  bodyVi: string;
  featured: boolean;
  horseSlugs: string[];
  sourceUrl: string;
  version: number;
  editedByAdminAt: Date | null;
}

export interface AdminVenueDetail extends AdminVenueRow {
  events: AdminVenueEventRow[];
}

export interface AdminHorseRow {
  id: number;
  slug: string;
  name: string;
  nameJa: string | null;
  country: Country;
  foaledYear: number;
  sex: HorseSex;
  starts: number;
  wins: number;
  recordAsOf: string | null;
  active: boolean;
  legend: boolean;
  silkPattern: SilkPattern;
  silkColorA: string;
  silkColorB: string;
  sourceUrl: string;
  version: number;
  editedByAdminAt: Date | null;
}

export interface AdminJockeyRow {
  id: number;
  slug: string;
  name: string;
  nameJa: string | null;
  country: Country;
  noteEn: string;
  noteJa: string;
  noteVi: string;
  sourceUrl: string;
  version: number;
  editedByAdminAt: Date | null;
}

export interface AdminContentPage<T> {
  items: T[];
  total: number;
  page: number;
  pages: number;
}

export interface VenueRawInput {
  slug: string;
  name_en: string;
  name_ja: string;
  country: string;
  region: string;
  timezone: string;
  lat: string;
  lng: string;
  surface: string;
  direction: string;
  discipline: string;
  organiser: string;
  status: string;
  circumference_m: string;
  source_url: string;
}

export interface VenueEventRawInput {
  year: string;
  on_date: string;
  kind: string;
  title_en: string;
  title_ja: string;
  title_vi: string;
  summary_en: string;
  summary_ja: string;
  summary_vi: string;
  body_en: string;
  body_ja: string;
  body_vi: string;
  featured: string;
  horse_slugs: string;
  source_url: string;
}

export interface HorseRawInput {
  slug: string;
  name: string;
  name_ja: string;
  country: string;
  foaled_year: string;
  sex: string;
  starts: string;
  wins: string;
  record_as_of: string;
  active: string;
  legend: string;
  silk_pattern: string;
  silk_color_a: string;
  silk_color_b: string;
  source_url: string;
}

export interface JockeyRawInput {
  slug: string;
  name: string;
  name_ja: string;
  country: string;
  note_en: string;
  note_ja: string;
  note_vi: string;
  source_url: string;
}

export function zodIssuesToFieldMap(error: z.ZodError): ContentValidationFields {
  const fields: ContentValidationFields = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? String(issue.path[0]) : '_form';
    if (!fields[key]) {
      fields[key] = zodIssueToFieldIssue(issue);
    }
  }
  return fields;
}

export class ContentRollbackError<TCurrent> extends Error {
  readonly payload: ContentMutationError<TCurrent>;
  constructor(payload: ContentMutationError<TCurrent>) {
    super('Content mutation rollback');
    this.payload = payload;
  }
}
