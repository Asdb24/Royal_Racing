export const WAVE2_RACE_HEADERS = [
  'slug',
  'name_en',
  'name_ja',
  'venue_slug',
  'on_date',
  'date_status',
  'grade',
  'pending_grade',
  'local_grade',
  'surface',
  'distance_m',
  'obstacle',
  'start_local',
  'source_url',
] as const;

export type Wave2Group = 'nar-local' | 'banei' | 'us-harness';
export type DateStatus = 'confirmed' | 'tentative';
export type Wave2Surface = 'dirt' | 'turf';

export interface CuratedRaceInput {
  slug?: string;
  name_en: string;
  name_ja?: string;
  venue_slug: string;
  on_date?: string;
  base_date_2026?: string;
  date_status: DateStatus;
  local_grade?: string;
  surface: Wave2Surface;
  distance_m: number;
  start_local?: string;
  source_url: string;
  holiday?: 'memorial_day' | 'independence_day' | 'labor_day' | 'thanksgiving' | false;
  holiday_offset?: number;
  notes?: string;
}

export interface OmittedRaceNote {
  name: string;
  venue_slug?: string;
  reason: string;
}

export interface BlockedPageNote {
  url: string;
  reason: string;
  replacement?: string;
}

export interface VenueProposal {
  slug: string;
  name_en: string;
  region: string;
  reason: string;
  source_url: string;
}

export interface CuratedDatasetFile {
  group: Wave2Group;
  part: string;
  sources: string[];
  races: CuratedRaceInput[];
  omitted_races: OmittedRaceNote[];
  blocked_pages: BlockedPageNote[];
  venue_proposals?: VenueProposal[];
  doubts: string[];
}

export interface Wave2RaceRow {
  slug: string;
  name_en: string;
  name_ja: string;
  venue_slug: string;
  on_date: string;
  date_status: DateStatus;
  grade: '';
  pending_grade: '';
  local_grade: string;
  surface: Wave2Surface;
  distance_m: string;
  obstacle: 'false';
  start_local: string;
  source_url: string;
}

export interface VenueMeta {
  slug: string;
  name_en: string;
  country: string;
  region: string;
  timezone: string;
  surface: string;
  discipline: string;
  organiser: string;
  status: string;
}
