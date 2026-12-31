'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { env, isDemoMode } from '@/env';
import { localizedPath } from '@/i18n/paths';
import { routing, type Locale } from '@/i18n/routing';
import { extendHold, getLimits } from '@/modules/booking';
import { isDemoResetInProgress } from '@/modules/demo';
import { getViewer } from '@/modules/identity';
import {
  buildPaymentGateways,
  startCheckout,
  type CheckoutError,
  type Gateway,
} from '@/modules/payments';
import { buildSignInRedirect } from '../../(account)/_actions/next-target';
import type {
  CheckoutActionState,
  CheckoutFormValues,
  ExtendHoldActionState,
} from './action-types';

const ORDER_CODE_PATTERN = /^RR[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/;

function resolveLocale(raw: FormDataEntryValue | null): Locale {
  if (typeof raw === 'string' && hasLocale(routing.locales, raw)) return raw;
  return routing.defaultLocale;
}

function readStringField(formData: FormData, name: string): string {
  const raw = formData.get(name);
  return typeof raw === 'string' ? raw : '';
}

function parseAddOnsFromForm(formData: FormData): {
  ok: true;
  choices: Array<{ raceDayAddOnId: number; quantity: number }>;
  valuesMap: Record<string, number>;
} | { ok: false; valuesMap: Record<string, number> } {
  const choices: Array<{ raceDayAddOnId: number; quantity: number }> = [];
  const valuesMap: Record<string, number> = {};
  for (const [key, rawValue] of formData.entries()) {
    if (!key.startsWith('addon_')) continue;
    const idText = key.slice('addon_'.length);
    if (!/^[1-9]\d{0,9}$/.test(idText) || typeof rawValue !== 'string') {
      return { ok: false, valuesMap };
    }
    const id = Number(idText);
    const trimmed = rawValue.trim();
    if (trimmed === '' || trimmed === '0') {
      valuesMap[idText] = 0;
      continue;
    }
    if (!/^\d+$/.test(trimmed)) return { ok: false, valuesMap };
    const quantity = Number(trimmed);
    if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > 10) {
      valuesMap[idText] = Number.isFinite(quantity) ? quantity : 0;
      return { ok: false, valuesMap };
    }
    valuesMap[idText] = quantity;
    if (quantity > 0) choices.push({ raceDayAddOnId: id, quantity });
  }
  return { ok: true, choices, valuesMap };
}

function buildBillingFieldErrors(
  values: CheckoutFormValues,
  tErrors: (key: 'INVALID_BILLING') => string,
): Record<string, string> {
  const errors: Record<string, string> = {};
  if (values.companyName.trim().length > 200) errors['billing-company'] = tErrors('INVALID_BILLING');
  if (values.address.trim().length > 400) errors['billing-address'] = tErrors('INVALID_BILLING');
  if (values.taxId.trim().length > 64) errors['billing-tax-id'] = tErrors('INVALID_BILLING');
  return errors;
}

function buildErrorState(
  errorCode: CheckoutError | 'INVALID_INPUT' | 'DEMO_RESET_IN_PROGRESS',
  message: string,
  values: CheckoutFormValues,
  fieldErrors: Record<string, string> = {},
): CheckoutActionState {
  return { status: 'error', errorCode, message, fieldErrors, values };
}

function readCheckoutForm(formData: FormData) {
  const locale = resolveLocale(formData.get('locale'));
  const orderCode = readStringField(formData, 'orderCode').trim();
  const rawGateway = readStringField(formData, 'gateway');
  const gateway: Gateway = rawGateway === 'stripe' ? 'stripe' : 'simulator';
  const parsedAddOns = parseAddOnsFromForm(formData);
  const values: CheckoutFormValues = {
    gateway,
    companyName: readStringField(formData, 'companyName'),
    address: readStringField(formData, 'address'),
    taxId: readStringField(formData, 'taxId'),
    addOns: parsedAddOns.valuesMap,
  };
  return { locale, orderCode, rawGateway, gateway, parsedAddOns, values };
}

export async function submitCheckoutAction(
  _prevState: CheckoutActionState,
  formData: FormData,
): Promise<CheckoutActionState> {
  const form = readCheckoutForm(formData);
  const t = await getTranslations({ locale: form.locale, namespace: 'checkout.errors' });
  const isValidOrderCode = ORDER_CODE_PATTERN.test(form.orderCode);
  const viewer = await getViewer(db(), await headers());
  if (!viewer) {
    const next = isValidOrderCode
      ? localizedPath(form.locale, `/checkout/${form.orderCode}`)
      : localizedPath(form.locale, '/tickets');
    redirect(buildSignInRedirect(form.locale, next));
  }

  if (
    !form.parsedAddOns.ok ||
    (form.rawGateway !== 'simulator' && form.rawGateway !== 'stripe') ||
    !isValidOrderCode
  ) {
    return buildErrorState('INVALID_INPUT', t('INVALID_INPUT'), form.values);
  }

  if (isDemoMode() && viewer.isDemo && (await isDemoResetInProgress(db()))) {
    return buildErrorState('DEMO_RESET_IN_PROGRESS', t('DEMO_RESET_IN_PROGRESS'), form.values);
  }

  const returnUrl = `${env().SITE_URL}${localizedPath(form.locale, `/orders/${form.orderCode}`)}?returning=1`;
  const result = await startCheckout(db(), buildPaymentGateways(), {
    userId: viewer.id,
    orderCode: form.orderCode,
    gateway: form.gateway,
    locale: form.locale,
    returnUrl,
    billing: {
      companyName: form.values.companyName,
      address: form.values.address,
      taxId: form.values.taxId,
    },
    addOns: form.parsedAddOns.choices,
  });

  if (result.ok) redirect(result.value.url);
  const fieldErrors =
    result.error === 'INVALID_BILLING' ? buildBillingFieldErrors(form.values, t) : {};
  return buildErrorState(result.error, t(result.error), form.values, fieldErrors);
}

export async function extendHoldAction(
  _prevState: ExtendHoldActionState,
  formData: FormData,
): Promise<ExtendHoldActionState> {
  const locale = resolveLocale(formData.get('locale'));
  const orderCode = readStringField(formData, 'orderCode').trim();
  const isValidOrderCode = ORDER_CODE_PATTERN.test(orderCode);
  const headerList = await headers();
  const viewer = await getViewer(db(), headerList);
  if (!viewer) {
    const next = isValidOrderCode
      ? localizedPath(locale, `/checkout/${orderCode}`)
      : localizedPath(locale, '/tickets');
    redirect(buildSignInRedirect(locale, next));
  }

  const orderId = Number(formData.get('orderId'));
  const t = await getTranslations({ locale, namespace: 'checkout' });
  if (!isValidOrderCode || !Number.isSafeInteger(orderId) || orderId <= 0) {
    return { status: 'error', message: t('errors.EXTEND_FAILED') };
  }
  const result = await extendHold(db(), { userId: viewer.id, orderId });
  if (!result.ok) {
    const key = result.error === 'BALLOT_ACTIVE' ? 'errors.EXTEND_BALLOT_ACTIVE' : 'errors.EXTEND_FAILED';
    return { status: 'error', message: t(key) };
  }
  const limits = await getLimits(db());
  revalidatePath(localizedPath(locale, `/checkout/${orderCode}`));
  return {
    status: 'success',
    message: t('extendHoldSuccess', { minutes: limits.holdMinutes }),
  };
}
