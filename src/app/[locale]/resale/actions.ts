'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { db } from '@/db/client';
import { isDemoMode } from '@/env';
import { MAX_PG_INT4 } from '@/db/int4';
import { localizedPath } from '@/i18n/paths';
import { routing, type Locale } from '@/i18n/routing';
import { isDemoResetInProgress } from '@/modules/demo';
import { getViewer } from '@/modules/identity';
import { holdResaleListing, type ResaleError } from '@/modules/resale';
import { buildSignInRedirect } from '../(account)/_actions/next-target';
import { STALE_LISTING_ERRORS, type HoldResaleFormState } from './action-types';

type HoldOutcome =
  | { ok: true; orderCode: string }
  | { ok: false; error: ResaleError | 'UNAUTHENTICATED' | 'DEMO_RESET_IN_PROGRESS' };

function resolveLocale(raw: unknown): Locale {
  if (typeof raw === 'string' && hasLocale(routing.locales, raw)) return raw;
  return routing.defaultLocale;
}

function revalidateResalePaths(): void {
  for (const loc of routing.locales) {
    revalidatePath(localizedPath(loc, '/resale'));
    revalidatePath(localizedPath(loc, '/tickets'));
  }
}

async function holdForViewer(listingId: number, locale: Locale): Promise<HoldOutcome> {
  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) return { ok: false, error: 'UNAUTHENTICATED' };
  if (isDemoMode() && viewer.isDemo && (await isDemoResetInProgress(database))) {
    return { ok: false, error: 'DEMO_RESET_IN_PROGRESS' };
  }
  const res = await holdResaleListing(database, { buyerId: viewer.id, listingId, locale });
  if (!res.ok) return { ok: false, error: res.error };
  revalidateResalePaths();
  return { ok: true, orderCode: res.value.order.code };
}

export async function holdResaleListingStateAction(
  prevState: HoldResaleFormState,
  formData: FormData,
): Promise<HoldResaleFormState> {
  const locale = resolveLocale(formData.get('locale'));
  const rawId = formData.get('listingId');
  const listingId = typeof rawId === 'string' && /^[1-9]\d{0,9}$/.test(rawId) ? Number(rawId) : NaN;
  if (!Number.isInteger(listingId) || listingId < 1 || listingId > MAX_PG_INT4) {
    return {
      attemptId: prevState.attemptId + 1,
      status: 'error',
      errorCode: 'INVALID_INPUT',
      refreshRequired: false,
    };
  }
  const res = await holdForViewer(listingId, locale);
  if (res.ok) {
    redirect(localizedPath(locale, `/checkout/${res.orderCode}`));
  }
  if (res.error === 'UNAUTHENTICATED') {
    redirect(buildSignInRedirect(locale, localizedPath(locale, `/resale/${listingId}`)));
  }
  const refreshRequired = STALE_LISTING_ERRORS.has(res.error);
  if (refreshRequired) {
    revalidatePath(localizedPath(locale, `/resale/${listingId}`));
    revalidatePath(localizedPath(locale, '/resale'));
  }
  return {
    attemptId: prevState.attemptId + 1,
    status: 'error',
    errorCode: res.error,
    refreshRequired,
  };
}
