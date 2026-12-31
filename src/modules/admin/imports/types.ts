import type { ImporterIssue, RetireBlock } from '@/importer/errors';
import type { AdminEditConflict } from '@/importer/types';
import type { ImportDatasetType } from './datasets';

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 5000;
export const PREVIEW_TTL_MINUTES = 30;
export const MAX_ACTIVE_PREVIEWS_PER_ACTOR = 5;

export interface ImportPreviewCounts {
  file: string;
  added: number;
  changed: number;
  unchanged: number;
  missing: string[];
  totalRows: number;
  /** Race days that keep the schedule an admin set, and those that lose it with their last race. */
  keptRaceDays?: string[];
  lostRaceDays?: string[];
}

export interface ImportPreviewDisplayRow {
  line: number;
  key: string;
  label: string;
}

export interface ImportPreviewResult {
  datasetType: ImportDatasetType;
  season: number | null;
  fileName: string;
  originalFilename: string;
  summary: ImportPreviewCounts;
  sampleRows: ImportPreviewDisplayRow[];
  errors: ImporterIssue[];
  blocked: RetireBlock[];
  adminConflicts: AdminEditConflict[];
  retireMissing: boolean;
  overwriteAdminEdits: boolean;
  canCommit: boolean;
  previewToken?: string;
  contentHash?: string;
  expiresAt?: Date;
}

export type PreviewCsvImportError =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'DEMO_READ_ONLY'
  | 'INVALID_DATASET'
  | 'INVALID_SEASON';

export type CommitCsvImportError =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'DEMO_READ_ONLY'
  | 'PREVIEW_NOT_FOUND'
  | 'EXPIRED'
  | 'ALREADY_USED'
  | 'HASH_MISMATCH'
  | 'DATA_CHANGED_SINCE_PREVIEW'
  | 'MISSING_ROWS'
  | { code: 'RETIRE_CONFIRM_MISMATCH'; expectedCount: number }
  | { code: 'RETIRE_BLOCKED'; blocked: RetireBlock[] }
  | { code: 'ADMIN_CONFLICT'; conflicts: AdminEditConflict[] }
  | { code: 'IMPORT_FAILED'; issues: ImporterIssue[] };

export interface CommitCsvImportResult {
  fileName: string;
  datasetType: ImportDatasetType;
  season: number | null;
  added: number;
  changed: number;
  unchanged: number;
  missing: number;
  retired: number;
  contentHash: string;
}
