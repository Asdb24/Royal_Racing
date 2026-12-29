'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { localizedPath } from '@/i18n/paths';
import { formatMoney } from '@/lib/money';
import { revalidateContentTags } from '@/lib/page-data';
import {
  adminCancelRaceDay,
  adminRefundOrder,
  adminRetryDeadJob,
  adminRetryFailedRefund,
  type AdminRecoveryError,
  type AdminRefundOrderError,
  type Currency,
} from '@/modules/admin';
import type { Locale } from '@/modules/identity';
import { buildPaymentGateways } from '@/modules/payments';
import {
  makeAdminError,
  makeAdminSuccess,
  makeAdminWarning,
  readAdminFormString,
  readAdminLocale,
  type AdminActionState,
} from './types';
import { readActionViewer } from './viewer';

const SAFE_SLUG_RE = /^[a-z0-9-]+$/i;
const SAFE_CODE_RE = /^RR[2-9A-HJ-NP-Z]{8}$/i;
const MAX_PG_INT4 = 2_147_483_647;

function parsePositiveInt(raw: string): number {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return 0;
  const num = Number(trimmed);
  return Number.isSafeInteger(num) && num >= 1 && num <= MAX_PG_INT4 ? num : 0;
}

function parseNonNegativeInt(raw: string): number {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return -1;
  const num = Number(trimmed);
  return Number.isSafeInteger(num) && num >= 0 && num <= MAX_PG_INT4 ? num : -1;
}

function mapRefundActionError(
  prev: AdminActionState,
  error: AdminRefundOrderError,
  ctx: {
    note: string;
    expectedAmountMinor: number;
    currency: Currency;
    locale: Parameters<typeof localizedPath>[0];
    tShared: (key: 'unauthenticated' | 'unauthorized') => string;
    t: (
      key:
        | 'errors.NOT_FOUND'
        | 'errors.NOTE_REQUIRED'
        | 'errors.NOTE_TOO_LONG'
        | 'errors.ALREADY_REFUNDED'
        | 'errors.NOT_REFUNDABLE'
        | 'errors.AMOUNT_CHANGED',
      vals?: { amount: string },
    ) => string;
  },
): AdminActionState {
  const baseValues = {
    note: ctx.note,
    expectedAmountMinor: String(Math.max(0, ctx.expectedAmountMinor)),
  };
  if (error === 'UNAUTHENTICATED') {
    return makeAdminError(prev, [{ message: ctx.tShared('unauthenticated') }], { values: baseValues });
  }
  if (error === 'FORBIDDEN') {
    return makeAdminError(prev, [{ message: ctx.tShared('unauthorized') }], { values: baseValues });
  }
  if (typeof error === 'object') {
    const latest = error.latestAmountMinor;
    return makeAdminError(
      prev,
      [{ message: ctx.t('errors.AMOUNT_CHANGED', { amount: formatMoney(latest, ctx.currency, ctx.locale) }) }],
      { values: { note: ctx.note, expectedAmountMinor: String(latest), amountChanged: 'true' } },
    );
  }
  const fieldId = error === 'NOTE_REQUIRED' || error === 'NOTE_TOO_LONG' ? 'order-refund-note' : undefined;
  return makeAdminError(prev, [{ fieldId, message: ctx.t(`errors.${error}`) }], { values: baseValues });
}

export async function refundOrderAction(
  prev: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.orderDetail' });
  const viewer = await readActionViewer();
  const orderId = parsePositiveInt(readAdminFormString(formData, 'orderId'));
  const expectedAmountMinor = parseNonNegativeInt(readAdminFormString(formData, 'expectedAmountMinor'));
  const orderCode = readAdminFormString(formData, 'orderCode').trim();
  const currency: Currency = readAdminFormString(formData, 'currency') === 'USD' ? 'USD' : 'JPY';
  const note = readAdminFormString(formData, 'note');

  const result = await adminRefundOrder(db(), viewer, { orderId, expectedAmountMinor, note });
  if (!result.ok) {
    return mapRefundActionError(prev, result.error, {
      note,
      expectedAmountMinor,
      currency,
      locale,
      tShared,
      t,
    });
  }

  if (SAFE_CODE_RE.test(orderCode)) {
    revalidatePath(localizedPath(locale, `/admin/orders/${orderCode.toUpperCase()}`));
  }
  revalidatePath(localizedPath(locale, '/admin/orders'));
  revalidatePath(localizedPath(locale, '/admin/audit'));
  revalidatePath(localizedPath(locale, '/admin/recovery'));
  revalidatePath(localizedPath(locale, '/admin'));
  return makeAdminSuccess(
    prev,
    t('refundSuccess', { amount: formatMoney(result.value.refundMinor, result.value.currency, locale) }),
  );
}

export async function cancelRaceDayAction(
  prev: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.cancelRaceDay' });
  const viewer = await readActionViewer();
  const raceDayId = parsePositiveInt(readAdminFormString(formData, 'raceDayId'));
  const slug = readAdminFormString(formData, 'slug').trim();
  const confirmVenueName = readAdminFormString(formData, 'confirmVenueName');
  const note = readAdminFormString(formData, 'note');

  const result = await adminCancelRaceDay(db(), viewer, { raceDayId, confirmVenueName, note });
  if (!result.ok) {
    if (result.error === 'UNAUTHENTICATED' || result.error === 'FORBIDDEN') {
      const key = result.error === 'UNAUTHENTICATED' ? 'unauthenticated' : 'unauthorized';
      return makeAdminError(prev, [{ message: tShared(key) }], { values: { confirmVenueName, note } });
    }
    const fieldId =
      result.error === 'CONFIRMATION_MISMATCH'
        ? 'cancel-venue-confirm'
        : result.error === 'NOTE_REQUIRED' || result.error === 'NOTE_TOO_LONG'
          ? 'cancel-race-day-note'
          : undefined;
    return makeAdminError(prev, [{ fieldId, message: t(`errors.${result.error}`) }], {
      values: { confirmVenueName, note },
    });
  }

  revalidateContentTags(['races']);
  if (SAFE_SLUG_RE.test(slug)) {
    revalidatePath(localizedPath(locale, `/admin/race-days/${slug}`));
    revalidatePath(localizedPath(locale, `/admin/race-days/${slug}/cancel`));
  }
  revalidatePath(localizedPath(locale, '/admin/race-days'));
  revalidatePath(localizedPath(locale, '/admin/orders'));
  revalidatePath(localizedPath(locale, '/admin/audit'));
  revalidatePath(localizedPath(locale, '/admin/recovery'));
  revalidatePath(localizedPath(locale, '/admin'));
  const isIncomplete =
    result.value.remainingPendingOrders > 0 || result.value.remainingPaidOrders > 0;
  if (isIncomplete) {
    return makeAdminWarning(
      prev,
      t('cancelIncomplete', {
        expired: result.value.expiredOrders,
        refunded: result.value.refundedOrders,
        remainingPending: result.value.remainingPendingOrders,
        remainingPaid: result.value.remainingPaidOrders,
      }),
      { values: { confirmVenueName, note } },
    );
  }
  return makeAdminSuccess(
    prev,
    t('cancelSuccess', { expired: result.value.expiredOrders, refunded: result.value.refundedOrders }),
  );
}

type RecoveryTranslator = (
  key: `errors.${Exclude<AdminRecoveryError, 'UNAUTHENTICATED' | 'FORBIDDEN'>}`,
) => string;

function revalidateRecoveryPages(locale: Locale): void {
  for (const path of ['/admin/recovery', '/admin/audit', '/admin/orders', '/admin']) {
    revalidatePath(localizedPath(locale, path));
  }
}

function describeRecoveryFailure(
  prev: AdminActionState,
  error: AdminRecoveryError,
  locale: Locale,
  t: RecoveryTranslator,
  tShared: (key: 'unauthenticated' | 'unauthorized') => string,
): AdminActionState {
  if (error === 'UNAUTHENTICATED') return makeAdminError(prev, [{ message: tShared('unauthenticated') }]);
  if (error === 'FORBIDDEN') return makeAdminError(prev, [{ message: tShared('unauthorized') }]);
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
