import type { ImportActionState } from '@/app/[locale]/admin/_actions/import-action-state';

export function resolveImportFocusTargetId(args: {
  commitIsLatest: boolean;
  previewState: ImportActionState;
  commitState: ImportActionState;
}): string | null {
  const { commitIsLatest, previewState, commitState } = args;
  if (previewState.attemptId === 0 && commitState.attemptId === 0) return null;

  if (commitIsLatest) {
    if (commitState.phase === 'committed' && Boolean(commitState.committed)) {
      return 'import-commit-success-heading';
    }
    if (commitState.phase === 'error') {
      return Boolean(commitState.preview) && Boolean(commitState.fieldErrors?.['import-retire-confirm'])
        ? 'import-retire-confirm'
        : 'import-action-alert';
    }
    return null;
  }

  if (previewState.phase === 'error') {
    const fieldErrors = previewState.fieldErrors;
    if (fieldErrors) {
      if (fieldErrors['import-file']) return 'import-file';
      if (fieldErrors['import-season']) return 'import-season';
      const firstKey = Object.keys(fieldErrors)[0];
      if (firstKey) return firstKey;
    }
    return 'import-action-alert';
  }

  if (previewState.phase === 'previewed' && previewState.preview) {
    const { preview } = previewState;
    if (preview.canCommit) return 'import-preview-heading';
    if (preview.errors.length > 0) return 'import-errors-heading';
    if (!preview.retireMissing && preview.summary.missing.length > 0) {
      return 'import-missing-blocked-heading';
    }
    if (preview.adminConflicts.length > 0) return 'import-admin-conflicts-heading';
    if (preview.blocked.length > 0) return 'import-blocked-heading';
    return 'import-preview-heading';
  }

  return null;
}
