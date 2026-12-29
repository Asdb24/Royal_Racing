import type { AdminEditConflict, RetireBlock } from '@/importer/types';
import type { ImportDatasetType } from './datasets';

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 5000;
export const PREVIEW_TTL_MINUTES = 30;

export type ImportUploadErrorCode =
  | 'EMPTY_FILE'
  | 'FILE_TOO_LARGE'
  | 'INVALID_UTF8'
  | 'BINARY_FILE'
  | 'TOO_MANY_ROWS'
  | 'INVALID_SEASON'
  | 'INVALID_DATASET'
  | 'CSV_SYNTAX'
  | 'HEADER_ERROR'
  | 'ROW_VALIDATION'
  | 'DUPLICATE_KEY'
  | 'REF_ERROR';

export interface ImportRowError {
  line: number | null;
  column: string | null;
  code: ImportUploadErrorCode;
  message: string;
  fixHint: string;
  snippet?: string;
}

export interface ImportPreviewCounts {
  file: string;
  added: number;
  changed: number;
  unchanged: number;
  missing: string[];
  totalRows: number;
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
  errors: ImportRowError[];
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
  | 'INVALID_DATASET'
  | 'INVALID_SEASON';

export type CommitCsvImportError =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'PREVIEW_NOT_FOUND'
  | 'EXPIRED'
  | 'ALREADY_USED'
  | 'HASH_MISMATCH'
  | 'DATA_CHANGED_SINCE_PREVIEW'
  | { code: 'RETIRE_CONFIRM_MISMATCH'; expectedCount: number }
  | { code: 'RETIRE_BLOCKED'; blocked: RetireBlock[] }
  | { code: 'ADMIN_CONFLICT'; conflicts: AdminEditConflict[] }
  | { code: 'IMPORT_FAILED'; message: string };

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
