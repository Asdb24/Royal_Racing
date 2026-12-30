'use server';

import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import type { Locale } from '@/i18n/routing';
import { adminRetryDeadJob, adminRetryFailedRefund, type AdminRecoveryError } from '@/modules/admin';
import { buildPaymentGateways } from '@/modules/payments';
import {
  adminAuthError,
  isAdminAuthError,
  parsePositiveInt,
  revalidateAdminPaths,
  type AdminAuthError,
} from './form-support';
import {
  makeAdminError,
  makeAdminSuccess,
  readAdminFormString,
  readAdminLocale,
  type AdminActionState,
} from './types';
import { readActionViewer } from './viewer';

type RecoveryTranslator = (
  key: `errors.${Exclude<AdminRecoveryError, AdminAuthError>}`,
) => string;

function revalidateRecoveryPages(locale: Locale): void {
  revalidateAdminPaths(locale, ['/admin/recovery', '/admin/audit', '/admin/orders', '/admin']);
}

function describeRecoveryFailure(
  prev: AdminActionState,
  error: AdminRecoveryError | 'DEMO_READ_ONLY',
  locale: Locale,
  t: RecoveryTranslator,
  tShared: (key: 'unauthenticated' | 'unauthorized' | 'demoReadOnly') => string,
): AdminActionState {
  if (isAdminAuthError(error)) {
    return adminAuthError(prev, error, tShared);
  }
  const message = t(`errors.${error}`);
  // The gateway had the refund all along, and the retry has just recorded that.
  if (error === 'REFUND_ALREADY_SUCCEEDED' || error === 'REFUND_STILL_PENDING') {
    revalidateRecoveryPages(locale);
    return makeAdminSuccess(prev, message);
  }
  return makeAdminError(prev, [{ message }]);
}

export async function retryFailedRefundAction(
  prev: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.recovery' });
  const viewer = await readActionViewer();
  const refundId = parsePositiveInt(readAdminFormString(formData, 'refundId'));
  const result = await adminRetryFailedRefund(db(), viewer, refundId, buildPaymentGateways());
  if (!result.ok) return describeRecoveryFailure(prev, result.error, locale, t, tShared);
  revalidateRecoveryPages(locale);
  return makeAdminSuccess(prev, t('refundRetried', { id: result.value.refundId }));
}

export async function retryDeadJobAction(
  prev: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.recovery' });
  const viewer = await readActionViewer();
  const jobId = parsePositiveInt(readAdminFormString(formData, 'jobId'));
  const result = await adminRetryDeadJob(db(), viewer, jobId, buildPaymentGateways());
  if (!result.ok) return describeRecoveryFailure(prev, result.error, locale, t, tShared);
  revalidateRecoveryPages(locale);
  return makeAdminSuccess(prev, t('jobRetried', { id: result.value.id }));
}
