'use server';

import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { parseDiscountPercent } from '@/lib/discount-percent';
import { revalidateContentTags } from '@/lib/page-data';
import { requireActor } from '@/modules/access';
import {
  changePackageStatus,
  createPackage,
  setPackageDays,
  updatePackage,
  type PackageAdminError,
  type PackageStatus,
} from '@/modules/packages';
import { adminAuthError, isAdminAuthError, parsePositiveInt, revalidateAdminPaths } from './form-support';
import {
  makeAdminError,
  makeAdminSuccess,
  readAdminFormString,
  readAdminLocale,
  type AdminActionState,
} from './types';
import { readActionViewer } from './viewer';

const PACKAGE_STATUSES = new Set<PackageStatus>(['draft', 'on_sale', 'closed', 'cancelled']);


function parseIdList(formData: FormData, key: string): number[] | null {
  const tokens = formData.getAll(key).flatMap((v) => String(v).split(',')).map((s) => s.trim()).filter(Boolean);
  const ids = tokens.map((s) => Number(s));
  if (ids.some((n) => !Number.isInteger(n) || n <= 0)) return null;
  return ids;
}

function readPackageFormValues(formData: FormData) {
  return {
    slug: readAdminFormString(formData, 'slug'),
    venueId: readAdminFormString(formData, 'venueId'),
    discountPercent: readAdminFormString(formData, 'discountPercent'),
    nameEn: readAdminFormString(formData, 'nameEn'),
    nameJa: readAdminFormString(formData, 'nameJa'),
    nameVi: readAdminFormString(formData, 'nameVi'),
    descriptionEn: readAdminFormString(formData, 'descriptionEn'),
    descriptionJa: readAdminFormString(formData, 'descriptionJa'),
    descriptionVi: readAdminFormString(formData, 'descriptionVi'),
  };
}

function packageErrorFieldId(error: PackageAdminError, section: 'create' | 'update' | 'days' | 'status'): string | undefined {
  if (section === 'days' && (error === 'MIN_DAYS_REQUIRED' || error === 'VENUE_MISMATCH' || error === 'BALLOT_ACTIVE' || error === 'DAYS_NOT_READY')) {
    return 'pkg-days';
  }
  if (error === 'SLUG_TAKEN' || error === 'RESERVED_DEMO_SLUG') return 'pkg-slug';
  if (error === 'PACKAGE_HAS_DAYS') return 'pkg-venue';
  if (error === 'ZERO_DISCOUNTED_PRICE') return 'pkg-discount';
  return undefined;
}

export async function createPackageAction(
  prev: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const [tShared, t] = await Promise.all([
    getTranslations({ locale, namespace: 'admin.shared' }),
    getTranslations({ locale, namespace: 'admin.packages' }),
  ]);
  const viewer = await readActionViewer();
  const values = readPackageFormValues(formData);
  const auth = await requireActor(db(), viewer, 'admin');
  if (!auth.ok) return adminAuthError(prev, auth.error, tShared, values);
  const slug = values.slug.trim();
  const venueId = parsePositiveInt(values.venueId);
  const discountBps = parseDiscountPercent(values.discountPercent);
  if (discountBps === null) {
    return makeAdminError(prev, [{ fieldId: 'pkg-discount', message: t('errors.INVALID_INPUT') }], { values });
  }

  const result = await createPackage(db(), viewer, {
    slug,
    venueId,
    nameEn: values.nameEn,
    nameJa: values.nameJa,
    nameVi: values.nameVi,
    descriptionEn: values.descriptionEn,
    descriptionJa: values.descriptionJa,
    descriptionVi: values.descriptionVi,
    discountBps,
  });
  if (!result.ok) {
    if (isAdminAuthError(result.error)) return adminAuthError(prev, result.error, tShared, values);
    return makeAdminError(
      prev,
      [{ fieldId: packageErrorFieldId(result.error, 'create'), message: t(`errors.${result.error}`) }],
      { values },
    );
  }
  revalidateContentTags(['races']);
  revalidateAdminPaths(locale, ['/admin/packages', '/packages', '/admin/audit']);
  return makeAdminSuccess(prev, t('created'), { createdSlug: result.value.slug, version: result.value.version });
}

export async function updatePackageAction(
  prev: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const [tShared, t] = await Promise.all([
    getTranslations({ locale, namespace: 'admin.shared' }),
    getTranslations({ locale, namespace: 'admin.packages' }),
  ]);
  const viewer = await readActionViewer();
  const values = readPackageFormValues(formData);
  const auth = await requireActor(db(), viewer, 'admin');
  if (!auth.ok) return adminAuthError(prev, auth.error, tShared, values);
  const packageId = parsePositiveInt(readAdminFormString(formData, 'packageId'));
  const expectedVersion = parsePositiveInt(readAdminFormString(formData, 'version'));
  const discountBps = values.discountPercent.trim() ? parseDiscountPercent(values.discountPercent) : undefined;
  const venueId = values.venueId.trim() ? parsePositiveInt(values.venueId) : undefined;
  if (discountBps === null) {
    return makeAdminError(prev, [{ fieldId: 'pkg-discount', message: t('errors.INVALID_INPUT') }], { values });
  }

  const result = await updatePackage(db(), viewer, {
    packageId,
    expectedVersion,
    nameEn: formData.has('nameEn') ? values.nameEn : undefined,
    nameJa: formData.has('nameJa') ? values.nameJa : undefined,
    nameVi: formData.has('nameVi') ? values.nameVi : undefined,
    descriptionEn: formData.has('descriptionEn') ? values.descriptionEn : undefined,
    descriptionJa: formData.has('descriptionJa') ? values.descriptionJa : undefined,
    descriptionVi: formData.has('descriptionVi') ? values.descriptionVi : undefined,
    discountBps,
    venueId,
  });
  if (!result.ok) {
    if (isAdminAuthError(result.error)) return adminAuthError(prev, result.error, tShared, values);
    return makeAdminError(
      prev,
      [{ fieldId: packageErrorFieldId(result.error, 'update'), message: t(`errors.${result.error}`) }],
      { values, stale: result.error === 'STALE_VERSION' },
    );
  }
  revalidateContentTags(['races']);
  revalidateAdminPaths(locale, ['/admin/packages', `/admin/packages/${result.value.slug}`, '/packages', `/packages/${result.value.slug}`, '/admin/audit']);
  return makeAdminSuccess(prev, t('updated'), { values, version: result.value.version });
}

export async function setPackageDaysAction(
  prev: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const [tShared, t] = await Promise.all([
    getTranslations({ locale, namespace: 'admin.shared' }),
    getTranslations({ locale, namespace: 'admin.packages' }),
  ]);
  const viewer = await readActionViewer();
  const values = { raceDayIds: formData.getAll('raceDayIds').map(String).join(',') };
  const auth = await requireActor(db(), viewer, 'admin');
  if (!auth.ok) return adminAuthError(prev, auth.error, tShared, values);
  const packageId = parsePositiveInt(readAdminFormString(formData, 'packageId'));
  const expectedVersion = parsePositiveInt(readAdminFormString(formData, 'version'));
  const raceDayIds = parseIdList(formData, 'raceDayIds');
  if (!raceDayIds) {
    return makeAdminError(prev, [{ fieldId: 'pkg-days', message: t('errors.INVALID_INPUT') }], { values });
  }

  const result = await setPackageDays(db(), viewer, { packageId, expectedVersion, raceDayIds });
  if (!result.ok) {
    if (isAdminAuthError(result.error)) return adminAuthError(prev, result.error, tShared, values);
    return makeAdminError(
      prev,
      [{ fieldId: packageErrorFieldId(result.error, 'days'), message: t(`errors.${result.error}`) }],
      { values, stale: result.error === 'STALE_VERSION' },
    );
  }
  revalidateContentTags(['races']);
  revalidateAdminPaths(locale, ['/admin/packages', `/admin/packages/${result.value.slug}`, '/packages', `/packages/${result.value.slug}`, '/admin/audit']);
  return makeAdminSuccess(prev, t('daysUpdated'), { values, version: result.value.version });
}

export async function changePackageStatusAction(
  prev: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const [tShared, t] = await Promise.all([
    getTranslations({ locale, namespace: 'admin.shared' }),
    getTranslations({ locale, namespace: 'admin.packages' }),
  ]);
  const viewer = await readActionViewer();
  const auth = await requireActor(db(), viewer, 'admin');
  if (!auth.ok) return adminAuthError(prev, auth.error, tShared);
  const packageId = parsePositiveInt(readAdminFormString(formData, 'packageId'));
  const expectedVersion = parsePositiveInt(readAdminFormString(formData, 'version'));
  const from = readAdminFormString(formData, 'from') as PackageStatus;
  const to = readAdminFormString(formData, 'to') as PackageStatus;
  if (!PACKAGE_STATUSES.has(from) || !PACKAGE_STATUSES.has(to)) {
    return makeAdminError(prev, [{ message: t('errors.INVALID_STATUS') }]);
  }

  const result = await changePackageStatus(db(), viewer, { packageId, from, to, expectedVersion });
  if (!result.ok) {
    if (isAdminAuthError(result.error)) return adminAuthError(prev, result.error, tShared);
    return makeAdminError(
      prev,
      [{ message: t(`errors.${result.error}`) }],
      { stale: result.error === 'STALE_VERSION' },
    );
  }
  revalidateContentTags(['races']);
  revalidateAdminPaths(locale, ['/admin/packages', `/admin/packages/${result.value.slug}`, '/packages', `/packages/${result.value.slug}`, '/admin/audit']);
  return makeAdminSuccess(prev, t('statusUpdated'), { version: result.value.version });
}
