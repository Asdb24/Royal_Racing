'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { localizedPath } from '@/i18n/paths';
import { resolveImportCacheTags } from '@/lib/cache-tags';
import { revalidateContentTags } from '@/lib/page-data';
import {
  commitCsvImport,
  getStoredImportPreview,
  MAX_IMPORT_BYTES,
  previewCsvImport,
} from '@/modules/admin';
import type { ImportActionState } from './import-action-state';
import { readAdminFormString, readAdminLocale } from './types';
import { readActionViewer } from './viewer';

function parseSeason(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!/^\d{4}$/.test(trimmed)) return undefined;
  return Number(trimmed);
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
  const season = parseSeason(readAdminFormString(formData, 'season'));
  const retireMissing = formData.get('retireMissing') === 'true' || formData.get('retireMissing') === 'on';
  const overwriteAdminEdits = formData.get('overwriteAdminEdits') === 'true' || formData.get('overwriteAdminEdits') === 'on';
  const fileEntry = formData.get('file');

  if (!(fileEntry instanceof File) || fileEntry.size === 0) {
    return { attemptId: prev.attemptId + 1, updatedAt: Date.now(), phase: 'error', message: t('errors.FILE_REQUIRED'), fieldErrors: { 'import-file': t('errors.FILE_REQUIRED') } };
  }
  if (fileEntry.size > MAX_IMPORT_BYTES) {
    return { attemptId: prev.attemptId + 1, updatedAt: Date.now(), phase: 'error', message: t('errors.FILE_TOO_LARGE'), fieldErrors: { 'import-file': t('errors.FILE_TOO_LARGE') } };
  }

  const bytes = new Uint8Array(await fileEntry.arrayBuffer());
  const result = await previewCsvImport(db(), viewer, {
    datasetType,
    season,
    originalFilename: fileEntry.name,
    bytes,
    retireMissing,
    overwriteAdminEdits,
  });

  if (!result.ok) {
    const msg =
      result.error === 'UNAUTHENTICATED'
        ? tShared('unauthenticated')
        : result.error === 'FORBIDDEN'
          ? tShared('unauthorized')
          : t(`errors.${result.error}`);
    return {
      attemptId: prev.attemptId + 1,
      updatedAt: Date.now(),
      phase: 'error',
      message: msg,
      fieldErrors: result.error === 'INVALID_SEASON' ? { 'import-season': msg } : undefined,
    };
  }

  return {
    attemptId: prev.attemptId + 1,
    updatedAt: Date.now(),
    phase: 'previewed',
    preview: result.value,
    message: result.value.canCommit ? t('previewReady') : t('previewBlocked'),
  };
}

function formatCommitError(
  error: Exclude<Awaited<ReturnType<typeof commitCsvImport>>, { ok: true }>['error'],
  tShared: (k: 'unauthenticated' | 'unauthorized') => string,
  t: (k: string, vals?: Record<string, string | number>) => string,
): { message: string; fieldErrors?: Record<string, string> } {
  if (error === 'UNAUTHENTICATED') return { message: tShared('unauthenticated') };
  if (error === 'FORBIDDEN') return { message: tShared('unauthorized') };
  if (typeof error === 'string') return { message: t(`errors.${error}`) };
  if (error.code === 'RETIRE_CONFIRM_MISMATCH') {
    const message = t('errors.RETIRE_CONFIRM_MISMATCH', { count: error.expectedCount });
    return { message, fieldErrors: { 'import-retire-confirm': message } };
  }
  if (error.code === 'RETIRE_BLOCKED') {
    return { message: t('errors.RETIRE_BLOCKED', { count: error.blocked.length }) };
  }
  if (error.code === 'ADMIN_CONFLICT') {
    return { message: t('errors.ADMIN_CONFLICT', { count: error.conflicts.length }) };
  }
  return { message: error.message };
}

export async function commitImportAction(
  prev: ImportActionState,
  formData: FormData,
): Promise<ImportActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.import' });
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
    const formatted = formatCommitError(result.error, tShared, (k, v) => t(k as 'errors.EXPIRED', v));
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
      file: result.value.fileName,
      added: result.value.added,
      changed: result.value.changed,
      retired: result.value.retired,
    }),
  };
}
