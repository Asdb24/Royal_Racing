'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { db } from '@/db/client';
import { MAX_PG_INT4 } from '@/db/int4';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import { getViewer } from '@/modules/identity';
import {
  claimWaitlistOffer,
  leaveWaitlist,
  type ClaimWaitlistError,
  type LeaveWaitlistError,
} from '@/modules/waitlist';
import type { SerializedHeldOrder } from '@/app/[locale]/race-days/[slug]/actions';
import { readServerTimeIso, serializeHeldOrder } from '@/app/[locale]/race-days/[slug]/serialize-hold';

const positiveInt4 = z.number().int().min(1).max(MAX_PG_INT4);
const localeSchema = z.enum(['en', 'ja', 'vi']);
const entryIdObjSchema = z.object({ entryId: positiveInt4 });
const claimObjSchema = z.object({ entryId: positiveInt4, locale: localeSchema });

export type AccountLeaveWaitlistResult =
  | { ok: true; serverTime: string }
  | { ok: false; error: LeaveWaitlistError | 'UNAUTHENTICATED' | 'INVALID_INPUT' };

export type AccountClaimWaitlistResult =
  | { ok: true; order: SerializedHeldOrder; serverTime: string }
  | { ok: false; error: ClaimWaitlistError | { code: 'UNAUTHENTICATED' } };

function parseLocale(raw: unknown): Locale {
  return raw === 'ja' || raw === 'vi' ? raw : 'en';
}

function parseEntryId(raw: unknown): number | null {
  const numParsed = positiveInt4.safeParse(raw);
  if (numParsed.success) return numParsed.data;
  const objParsed = entryIdObjSchema.safeParse(raw);
  return objParsed.success ? objParsed.data.entryId : null;
}

function parseFormInt(raw: FormDataEntryValue | null): number {
  const str = typeof raw === 'string' ? raw.trim() : '';
  return /^\d+$/.test(str) ? Number.parseInt(str, 10) : Number.NaN;
}

function revalidateAccountWaitlist(locale?: Locale): void {
  const locales: readonly Locale[] = locale ? [locale] : ['en', 'ja', 'vi'];
  for (const loc of locales) {
    revalidatePath(localizedPath(loc, '/account/waitlist'));
    revalidatePath(localizedPath(loc, '/account'));
  }
}

export async function leaveAccountWaitlistAction(
  rawInput: unknown,
  localeArg?: unknown,
): Promise<AccountLeaveWaitlistResult> {
  const entryId = parseEntryId(rawInput);
  if (entryId === null) return { ok: false, error: 'INVALID_INPUT' };
  const locale = localeArg === 'en' || localeArg === 'ja' || localeArg === 'vi' ? localeArg : undefined;
  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) return { ok: false, error: 'UNAUTHENTICATED' };

  const res = await leaveWaitlist(database, { userId: viewer.id, entryId });
  if (!res.ok) return { ok: false, error: res.error };
  revalidateAccountWaitlist(locale);
  return { ok: true, serverTime: await readServerTimeIso(database) };
}

export async function claimAccountWaitlistOfferAction(
  rawInput: unknown,
  localeArg?: unknown,
): Promise<AccountClaimWaitlistResult> {
  const boundEntry = positiveInt4.safeParse(rawInput);
  const parsed = boundEntry.success
    ? { entryId: boundEntry.data, locale: parseLocale(localeArg) }
    : claimObjSchema.safeParse(rawInput).success
      ? claimObjSchema.parse(rawInput)
      : null;
  if (!parsed) return { ok: false, error: { code: 'NOT_FOUND' } };

  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) return { ok: false, error: { code: 'UNAUTHENTICATED' } };
  if (!viewer.emailVerified) return { ok: false, error: { code: 'EMAIL_NOT_VERIFIED' } };

  const res = await claimWaitlistOffer(database, {
    userId: viewer.id,
    entryId: parsed.entryId,
    locale: parsed.locale,
  });
  if (!res.ok) return { ok: false, error: res.error };
  revalidateAccountWaitlist(parsed.locale);
  return { ok: true, ...(await serializeHeldOrder(database, res.value)) };
}

export async function leaveAccountWaitlistFormAction(formData: FormData): Promise<void> {
  const locale = parseLocale(formData.get('locale'));
  const res = await leaveAccountWaitlistAction(parseFormInt(formData.get('entryId')), locale);
  const basePath = localizedPath(locale, '/account/waitlist');
  if (!res.ok && res.error === 'UNAUTHENTICATED') {
    redirect(`${localizedPath(locale, '/sign-in')}?next=${encodeURIComponent(basePath)}`);
  }
  redirect(`${basePath}${res.ok ? '?waitlist=left' : `?waitlistError=${res.error}`}`);
}

export async function claimAccountWaitlistOfferFormAction(formData: FormData): Promise<void> {
  const locale = parseLocale(formData.get('locale'));
  const basePath = localizedPath(locale, '/account/waitlist');
  const res = await claimAccountWaitlistOfferAction({
    entryId: parseFormInt(formData.get('entryId')),
    locale,
  });
  if (res.ok) {
    redirect(localizedPath(locale, `/checkout/${res.order.code}`));
  }
  if (res.error.code === 'UNAUTHENTICATED') {
    redirect(`${localizedPath(locale, '/sign-in')}?next=${encodeURIComponent(basePath)}`);
  }
  if (res.error.code === 'EMAIL_NOT_VERIFIED') {
    redirect(localizedPath(locale, '/verify'));
  }
  redirect(`${basePath}?waitlistError=${res.error.code}`);
}
