'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { localizedHref, localizedPath } from '@/i18n/paths';
import { routing, type Locale } from '@/i18n/routing';
import { adminCancelResaleListing } from '@/modules/resale';
import { adminAuthError, isAdminAuthError, parsePositiveInt, revalidateAdminPaths } from './form-support';
import {
  makeAdminError,
  readAdminFormString,
  readAdminLocale,
  type AdminActionState,
} from './types';
import { readActionViewer } from './viewer';

const SAFE_ORDER_CODE_RE = /^RR[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/i;

function revalidateResalePublicPaths(locale: Locale, sellerOrderCode: string): void {
  const adminPaths = ['/admin/resale', '/admin/audit', '/admin/orders', '/admin'];
  if (SAFE_ORDER_CODE_RE.test(sellerOrderCode)) {
    adminPaths.push(`/admin/orders/${sellerOrderCode.toUpperCase()}`);
  }
  revalidateAdminPaths(locale, adminPaths);
  for (const loc of routing.locales) {
    revalidatePath(localizedPath(loc, '/tickets'));
    revalidatePath(localizedPath(loc, '/account'));
    revalidatePath(localizedPath(loc, '/resale'));
  }
}

export async function cancelAdminResaleListingAction(
  prev: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.resale.cancelPage' });
  const viewer = await readActionViewer();
  const listingId = parsePositiveInt(readAdminFormString(formData, 'listingId'));
  const note = readAdminFormString(formData, 'note');
  const sellerOrderCode = readAdminFormString(formData, 'sellerOrderCode').trim();
  const values = { note };

  const result = await adminCancelResaleListing(db(), viewer, { listingId, note });
  if (result.ok) {
    revalidateResalePublicPaths(locale, sellerOrderCode);
    redirect(localizedHref(locale, `/admin/resale?cancelled=${encodeURIComponent(String(listingId))}`));
  }

  const { error } = result;
  if (isAdminAuthError(error)) {
    return adminAuthError(prev, error, tShared, values);
  }
  const noteFieldId = 'admin-resale-cancel-note';
  const field =
    error === 'NOTE_REQUIRED' || error === 'NOTE_TOO_LONG'
      ? { fieldId: noteFieldId, fieldLabel: t('noteLabel') }
      : {};
  const msg =
    error === 'NOTE_REQUIRED' ||
    error === 'NOTE_TOO_LONG' ||
    error === 'LISTING_NOT_AVAILABLE' ||
    error === 'NOT_FOUND'
      ? t(`errors.${error}`)
      : t('errors.GENERIC');
  return makeAdminError(prev, [{ ...field, message: msg }], { values });
}
