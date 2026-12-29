'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { db } from '@/db/client';
import { localizedPath } from '@/i18n/paths';
import { routing, type Locale } from '@/i18n/routing';
import { extendHold, releaseOrder } from '@/modules/booking';
import { getViewer, safeNext } from '@/modules/identity';
import { buildSignInRedirect } from '../../(account)/_actions/next-target';

function resolveLocale(raw: FormDataEntryValue | null): Locale {
  if (typeof raw === 'string' && hasLocale(routing.locales, raw)) return raw;
  return routing.defaultLocale;
}

function parseOrderId(raw: FormDataEntryValue | null): number | null {
  const num = Number(raw);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

function resolveReturnPath(raw: FormDataEntryValue | null, locale: Locale): string {
  const safe = typeof raw === 'string' ? safeNext(raw) : null;
  return safe ?? localizedPath(locale, '/season');
}

function revalidatePathOnly(returnTo: string): void {
  const pathOnly = returnTo.split(/[?#]/, 1)[0] || '/';
  revalidatePath(pathOnly);
}

export async function extendHoldFormAction(formData: FormData): Promise<void> {
  const locale = resolveLocale(formData.get('locale'));
  const returnTo = resolveReturnPath(formData.get('returnTo'), locale);
  const viewer = await getViewer(db(), await headers());
  if (!viewer) redirect(buildSignInRedirect(locale, returnTo));

  const orderId = parseOrderId(formData.get('orderId'));
  if (orderId !== null) {
    await extendHold(db(), { userId: viewer.id, orderId });
  }
  revalidatePathOnly(returnTo);
  redirect(returnTo);
}

export async function releaseHoldFormAction(formData: FormData): Promise<void> {
  const locale = resolveLocale(formData.get('locale'));
  const returnTo = resolveReturnPath(formData.get('returnTo'), locale);
  const viewer = await getViewer(db(), await headers());
  if (!viewer) redirect(buildSignInRedirect(locale, returnTo));

  const orderId = parseOrderId(formData.get('orderId'));
  if (orderId !== null) {
    await releaseOrder(db(), { userId: viewer.id, orderId });
  }
  revalidatePathOnly(returnTo);
  redirect(returnTo);
}
