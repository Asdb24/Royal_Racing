import type { CommitCsvImportResult, ImportPreviewResult } from '@/modules/admin';

export interface ImportActionState {
  attemptId: number;
  updatedAt: number;
  phase: 'idle' | 'previewed' | 'committed' | 'error';
  message?: string;
  preview?: ImportPreviewResult;
  committed?: CommitCsvImportResult;
  fieldErrors?: Record<string, string>;
}

export const INITIAL_IMPORT_ACTION_STATE: ImportActionState = {
  attemptId: 0,
  updatedAt: 0,
  phase: 'idle',
};
