'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { localizedPath } from '@/i18n/paths';
import { formatCommitError } from '@/lib/admin-import-errors';
import { resolveImportCacheTags } from '@/lib/cache-tags';
import { revalidateContentTags } from '@/lib/page-data';
import {
  commitCsvImport,
  getStoredImportPreview,
  MAX_IMPORT_BYTES,
  previewCsvImport,
} from '@/modules/admin';
import type { ImportActionState, ImportSubmittedValues } from './import-action-state';
import { readAdminFormString, readAdminLocale } from './types';
import { readActionViewer } from './viewer';

function parseSeason(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!/^\d{4}$/.test(trimmed)) return undefined;
  return Number(trimmed);
}

function formatCommitDatasetLabel(
  t: (key: 'datasets.jra-graded') => string,
  datasetType: string,
  season: number | null,
): string {
  const label = t(`datasets.${datasetType}` as 'datasets.jra-graded');
  return season ? `${label} (${season})` : label;
}

function previewErrorState(
  prev: ImportActionState,
  message: string,
  values: ImportSubmittedValues,
  fieldErrors?: Record<string, string>,
): ImportActionState {
  return {
    attemptId: prev.attemptId + 1,
    updatedAt: Date.now(),
    phase: 'error',
    message,
    fieldErrors,
    values,
  };
}

export async function previewImportAction(
  prev: ImportActionState,
  formData: FormData,
): Promise<ImportActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.import' });
  const viewer = await readActionViewer();

  const datasetType = readAdminFormString(formData, 'datasetType').trim();
  const rawSeason = readAdminFormString(formData, 'season');
  const season = parseSeason(rawSeason);
  const retireMissing = formData.get('retireMissing') === 'true' || formData.get('retireMissing') === 'on';
  const overwriteAdminEdits = formData.get('overwriteAdminEdits') === 'true' || formData.get('overwriteAdminEdits') === 'on';
  const submitted: ImportSubmittedValues = { datasetType, season: rawSeason, retireMissing, overwriteAdminEdits };
  const fileEntry = formData.get('file');

  if (!(fileEntry instanceof File) || fileEntry.size === 0) {
    const msg = t('errors.FILE_REQUIRED');
    return previewErrorState(prev, msg, submitted, { 'import-file': msg });
  }
  if (fileEntry.size > MAX_IMPORT_BYTES) {
    const msg = t('errors.FILE_TOO_LARGE');
    return previewErrorState(prev, msg, submitted, { 'import-file': msg });
  }

  const bytes = new Uint8Array(await fileEntry.arrayBuffer());
  const result = await previewCsvImport(db(), viewer, {
    datasetType, season, originalFilename: fileEntry.name, bytes, retireMissing, overwriteAdminEdits,
  });

  if (!result.ok) {
    const msg = result.error === 'UNAUTHENTICATED'
      ? tShared('unauthenticated')
      : result.error === 'FORBIDDEN'
        ? tShared('unauthorized')
        : t(`errors.${result.error}`);
    return previewErrorState(prev, msg, submitted, result.error === 'INVALID_SEASON' ? { 'import-season': msg } : undefined);
  }

  return {
    attemptId: prev.attemptId + 1,
    updatedAt: Date.now(),
    phase: 'previewed',
    preview: result.value,
    message: result.value.canCommit ? t('previewReady') : t('previewBlocked'),
    values: submitted,
  };
}

export async function commitImportAction(
  prev: ImportActionState,
  formData: FormData,
): Promise<ImportActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.import' });
  const tContent = await getTranslations({ locale, namespace: 'admin.content' });
  const viewer = await readActionViewer();

  const previewToken = readAdminFormString(formData, 'previewToken').trim();
  const expectedHash = readAdminFormString(formData, 'contentHash').trim();
  const rawConfirm = readAdminFormString(formData, 'confirmRetireCount').trim();
  const confirmRetireCount = /^\d+$/.test(rawConfirm) ? Number(rawConfirm) : undefined;

  const result = await commitCsvImport(db(), viewer, {
    previewToken,
    expectedHash,
    confirmRetireCount,
  });

  if (!result.ok) {
    const formatted = formatCommitError(
      result.error,
      (k, v) => tShared(k as 'unauthenticated', v),
      (k, v) => t(k as 'errors.EXPIRED', v),
      (k, v) => tContent(k as 'errors.NOT_FOUND', v),
    );
    const keepPreview = typeof result.error === 'object' && result.error.code === 'RETIRE_CONFIRM_MISMATCH';
    const fallbackPreview = keepPreview
      ? await getStoredImportPreview(db(), viewer, previewToken)
      : undefined;
    return {
      attemptId: prev.attemptId + 1,
      updatedAt: Date.now(),
      phase: 'error',
      message: formatted.message,
      fieldErrors: formatted.fieldErrors,
      preview: fallbackPreview,
      values: { confirmRetireCount: rawConfirm },
    };
  }

  revalidateContentTags(resolveImportCacheTags([{ file: result.value.fileName }]));
  revalidatePath(localizedPath(locale, '/season'));
  revalidatePath(localizedPath(locale, '/venues'));
  revalidatePath(localizedPath(locale, '/horses'));
  revalidatePath(localizedPath(locale, '/jockeys'));
  revalidatePath(localizedPath(locale, '/admin/import'));
  revalidatePath(localizedPath(locale, '/admin/audit'));
  revalidatePath(localizedPath(locale, '/admin'));

  return {
    attemptId: prev.attemptId + 1,
    updatedAt: Date.now(),
    phase: 'committed',
    committed: result.value,
    message: t('commitSuccess', {
      file: formatCommitDatasetLabel(t, result.value.datasetType, result.value.season),
      added: result.value.added,
      changed: result.value.changed,
      retired: result.value.retired,
    }),
  };
}
