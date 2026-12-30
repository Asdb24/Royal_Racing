'use server';

import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import type { Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import {
  adminRefundOrder,
  getAdminOrderDetail,
  type AdminOrderRefundPreview,
  type Currency,
} from '@/modules/admin';
import {
  adminAuthError,
  parseNonNegativeInt,
  parsePositiveInt,
  revalidateAdminPaths,
} from './form-support';
import {
  makeAdminError,
  makeAdminSuccess,
  readAdminFormString,
  readAdminLocale,
  type AdminActionState,
} from './types';
import { readActionViewer } from './viewer';

const SAFE_CODE_RE = /^RR[2-9A-HJ-NP-Z]{8}$/i;

function revalidateOrderPage(locale: Locale, orderCode: string): void {
  if (!SAFE_CODE_RE.test(orderCode)) return;
  revalidateAdminPaths(locale, [`/admin/orders/${orderCode.toUpperCase()}`]);
}

async function readFreshPreview(
  viewer: Awaited<ReturnType<typeof readActionViewer>>,
  orderCode: string,
): Promise<AdminOrderRefundPreview | undefined> {
  if (!SAFE_CODE_RE.test(orderCode)) return undefined;
  const detail = await getAdminOrderDetail(db(), viewer, orderCode);
  return detail.ok ? detail.value?.refundPreview : undefined;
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
  const expectedAmountMinor = parseNonNegativeInt(
    readAdminFormString(formData, 'expectedAmountMinor'),
  );
  const orderCode = readAdminFormString(formData, 'orderCode').trim();
  const currency: Currency = readAdminFormString(formData, 'currency') === 'USD' ? 'USD' : 'JPY';
  const note = readAdminFormString(formData, 'note');
  const values = { note, expectedAmountMinor: String(Math.max(0, expectedAmountMinor)) };

  const result = await adminRefundOrder(db(), viewer, { orderId, expectedAmountMinor, note });
  if (result.ok) {
    revalidateOrderPage(locale, orderCode);
    revalidateAdminPaths(locale, ['/admin/orders', '/admin/audit', '/admin/recovery', '/admin']);
    const amount = formatMoney(result.value.refundMinor, result.value.currency, locale);
    return makeAdminSuccess(prev, t('refundSuccess', { amount }));
  }

  const { error } = result;
  if (error === 'UNAUTHENTICATED' || error === 'FORBIDDEN') {
    return adminAuthError(prev, error, tShared, values);
  }
  if (typeof error === 'object') {
    revalidateOrderPage(locale, orderCode);
    const refundPreview = await readFreshPreview(viewer, orderCode);
    const latest = refundPreview?.amountMinor ?? error.latestAmountMinor;
    const amount = formatMoney(latest, currency, locale);
    return makeAdminError(prev, [{ message: t('errors.AMOUNT_CHANGED', { amount }) }], {
      values: { note, expectedAmountMinor: String(latest), amountChanged: 'true' },
      refundPreview,
    });
  }
  const field =
    error === 'NOTE_REQUIRED' || error === 'NOTE_TOO_LONG'
      ? { fieldId: 'order-refund-note', fieldLabel: t('refundNoteLabel') }
      : {};
  return makeAdminError(prev, [{ ...field, message: t(`errors.${error}`) }], { values });
}
