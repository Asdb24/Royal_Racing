'use server';

import { and, eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { MAX_PG_INT4 } from '@/db/int4';
import { orderItems, orders, tickets } from '@/db/schema';
import { isDemoMode } from '@/env';
import { localizedHref, localizedPath } from '@/i18n/paths';
import { routing, type Locale } from '@/i18n/routing';
import { formatMoney } from '@/lib/money';
import { isDemoResetInProgress } from '@/modules/demo';
import { getViewer } from '@/modules/identity';
import { createResaleListing, withdrawResaleListing } from '@/modules/resale';
import { parseResalePriceInput } from '@/ui/resale/seller-price-parse';
import { buildSignInRedirect } from '../(account)/_actions/next-target';
import {
  buildSellFieldError,
  buildSellFormError,
  sellPriceInputId,
  toSellerErrorKey,
  type SellTicketFormState,
  type WithdrawResaleFormState,
} from './resale-action-types';

function resolveLocale(raw: unknown): Locale {
  if (typeof raw === 'string' && hasLocale(routing.locales, raw)) return raw;
  return routing.defaultLocale;
}

function revalidateTicketAndResalePaths(): void {
  for (const loc of routing.locales) {
    revalidatePath(localizedPath(loc, '/tickets'));
    revalidatePath(localizedPath(loc, '/account'));
    revalidatePath(localizedPath(loc, '/resale'));
    revalidatePath(localizedPath(loc, '/admin/resale'));
  }
}

export async function sellTicketFormAction(
  prevState: SellTicketFormState,
  formData: FormData,
): Promise<SellTicketFormState> {
  const locale = resolveLocale(formData.get('locale'));
  const ticketCode = String(formData.get('ticketCode') ?? '').trim().toUpperCase();
  const rawAskPrice = String(formData.get('askPrice') ?? '');
  const fieldId = sellPriceInputId(ticketCode);
  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) {
    redirect(buildSignInRedirect(locale, localizedPath(locale, `/tickets/${encodeURIComponent(ticketCode)}/sell`)));
  }
  const t = await getTranslations({ locale, namespace: 'resale.sell' });
  if (isDemoMode() && viewer.isDemo && (await isDemoResetInProgress(database))) {
    return buildSellFormError(prevState, 'DEMO_RESET_IN_PROGRESS', t('errors.DEMO_RESET_IN_PROGRESS'), rawAskPrice);
  }
  const [ticketRow] = await database
    .select({ priceMinor: orderItems.priceMinor, currency: orders.currency })
    .from(tickets)
    .innerJoin(orders, eq(orders.id, tickets.orderId))
    .innerJoin(orderItems, eq(orderItems.id, tickets.orderItemId))
    .where(and(eq(tickets.code, ticketCode), eq(tickets.holderId, viewer.id), eq(orders.userId, viewer.id)));
  if (!ticketRow) {
    return buildSellFormError(prevState, 'NOT_FOUND', t('errors.NOT_FOUND'), rawAskPrice);
  }
  const fieldLabel = t(ticketRow.currency === 'JPY' ? 'priceFieldLabelJpy' : 'priceFieldLabelUsd');
  const maxPrice = formatMoney(Number(ticketRow.priceMinor), ticketRow.currency, locale);
  const parsed = parseResalePriceInput(rawAskPrice, ticketRow.currency, Number(ticketRow.priceMinor), locale);
  if (!parsed.ok) {
    const msg = parsed.error === 'PRICE_ABOVE_ORIGINAL'
      ? t('errors.PRICE_ABOVE_ORIGINAL', { maxPrice })
      : t(`errors.${parsed.error}`);
    return buildSellFieldError(prevState, fieldId, fieldLabel, parsed.error, msg, rawAskPrice);
  }
  const res = await createResaleListing(database, {
    actorId: viewer.id,
    ticketCode,
    askPriceMinor: parsed.minor,
  });
  if (!res.ok) {
    const key = toSellerErrorKey(res.error);
    const msg = key === 'PRICE_ABOVE_ORIGINAL' ? t('errors.PRICE_ABOVE_ORIGINAL', { maxPrice }) : t(`errors.${key}`);
    if (key === 'INVALID_PRICE' || key === 'PRICE_ABOVE_ORIGINAL') {
      return buildSellFieldError(prevState, fieldId, fieldLabel, res.error, msg, rawAskPrice);
    }
    return buildSellFormError(prevState, res.error, msg, rawAskPrice);
  }
  revalidateTicketAndResalePaths();
  redirect(localizedHref(locale, `/tickets?resale=listed&code=${encodeURIComponent(ticketCode)}`));
}

export async function withdrawTicketFormAction(
  prevState: WithdrawResaleFormState,
  formData: FormData,
): Promise<WithdrawResaleFormState> {
  const locale = resolveLocale(formData.get('locale'));
  const rawId = String(formData.get('listingId') ?? '').trim();
  const listingId = /^[1-9]\d{0,9}$/.test(rawId) ? Number(rawId) : NaN;
  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) {
    redirect(buildSignInRedirect(locale, localizedPath(locale, '/tickets')));
  }
  const t = await getTranslations({ locale, namespace: 'resale.sell' });
  if (!Number.isInteger(listingId) || listingId <= 0 || listingId > MAX_PG_INT4) {
    const msg = t('errors.INVALID_INPUT');
    return {
      status: 'error', attemptId: prevState.attemptId + 1, listingId: null,
      message: msg, errorCode: 'INVALID_INPUT', errors: [{ message: msg }],
    };
  }
  if (isDemoMode() && viewer.isDemo && (await isDemoResetInProgress(database))) {
    const msg = t('errors.DEMO_RESET_IN_PROGRESS');
    return {
      status: 'error', attemptId: prevState.attemptId + 1, listingId,
      message: msg, errorCode: 'DEMO_RESET_IN_PROGRESS', errors: [{ message: msg }],
    };
  }
  const res = await withdrawResaleListing(database, { actorId: viewer.id, listingId });
  if (!res.ok) {
    const msg = t(`errors.${toSellerErrorKey(res.error)}`);
    return {
      status: 'error', attemptId: prevState.attemptId + 1, listingId,
      message: msg, errorCode: res.error, errors: [{ message: msg }],
    };
  }
  revalidateTicketAndResalePaths();
  return {
    status: 'success', attemptId: prevState.attemptId + 1, listingId,
    message: t('successWithdrawn'), errorCode: null, errors: [],
  };
}
