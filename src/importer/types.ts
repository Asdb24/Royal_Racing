import type { ParsedCsvRow } from './csv';
import type { RaceSeriesRow } from './race-series';
import type {
  HorseJockeyRow,
  HorseRow,
  HorseTitleRow,
  JockeyRow,
  RaceRow,
  SourceGroup,
  VenueEventFilename,
  VenueEventRow,
  VenueRow,
} from './rows';

export interface LoadedSeasonFile {
  file: string;
  season: number;
  sourceGroup: SourceGroup;
  rows: ParsedCsvRow<RaceRow>[];
}

export interface LoadedVenueEventFile {
  file: VenueEventFilename;
  rows: ParsedCsvRow<VenueEventRow>[];
}

export interface LoadedImportData {
  venues: ParsedCsvRow<VenueRow>[] | null;
  seasonFiles: LoadedSeasonFile[];
  raceSeries: ParsedCsvRow<RaceSeriesRow>[] | null;
  horses: ParsedCsvRow<HorseRow>[] | null;
  horseTitles: ParsedCsvRow<HorseTitleRow>[] | null;
  jockeys: ParsedCsvRow<JockeyRow>[] | null;
  horseJockeys: ParsedCsvRow<HorseJockeyRow>[] | null;
  venueEventFiles: LoadedVenueEventFile[];
}

export interface FileImportReport {
  file: string;
  added: number;
  changed: number;
  missing: string[];
  retired?: string[];
}

export interface RetireBlock {
  file: string;
  key: string;
  table: string;
  referencedBy: string[];
  raceDaySlug?: string;
  reason?: string;
}

export interface AdminEditConflict {
  file: string;
  line?: number;
  key: string;
  table: string;
}

export interface ImportReport {
  files: FileImportReport[];
  ok: boolean;
  blocked?: RetireBlock[];
  adminConflicts?: AdminEditConflict[];
}
