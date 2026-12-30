'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { db } from '@/db/client';
import { MAX_PG_INT4 } from '@/db/int4';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import { BOOKING_LIMIT_BOUNDS } from '@/modules/booking';
import { getViewer } from '@/modules/identity';
import {
  claimWaitlistOffer,
  joinWaitlist,
  leaveWaitlist,
  type ClaimWaitlistError,
  type JoinWaitlistError,
  type LeaveWaitlistError,
} from '@/modules/waitlist';
import type { SerializedHeldOrder } from './actions';
import { readServerTimeIso, serializeHeldOrder } from './serialize-hold';

const positiveInt4 = z.number().int().min(1).max(MAX_PG_INT4);
const localeSchema = z.enum(['en', 'ja', 'vi']);
const MAX_TICKETS_CAP = BOOKING_LIMIT_BOUNDS.ticketsPerDay.max;

const joinSchema = z.object({
  raceDayId: positiveInt4,
  standId: positiveInt4,
  quantity: z.number().int().min(1).max(MAX_TICKETS_CAP),
});

const entryIdObjSchema = z.object({ entryId: positiveInt4 });
const claimObjSchema = z.object({ entryId: positiveInt4, locale: localeSchema });

export type JoinWaitlistActionResult =
  | { ok: true; entryId: number; position: number; serverTime: string }
  | { ok: false; error: JoinWaitlistError | { code: 'UNAUTHENTICATED' } };

export type LeaveWaitlistActionResult =
  | { ok: true; serverTime: string }
  | { ok: false; error: LeaveWaitlistError | 'UNAUTHENTICATED' | 'INVALID_INPUT' };

export type ClaimWaitlistActionResult =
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

function parseStandParam(raw: FormDataEntryValue | null): string {
  const str = typeof raw === 'string' ? raw : 'main';
  return str === 'bend' || str === 'main' || str === 'finish' || str === 'standing' ? str : 'main';
}

export async function joinWaitlistAction(rawInput: unknown): Promise<JoinWaitlistActionResult> {
  const parsed = joinSchema.safeParse(rawInput);
  if (!parsed.success) return { ok: false, error: { code: 'INVALID_SELECTION' } };
  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) return { ok: false, error: { code: 'UNAUTHENTICATED' } };
  if (!viewer.emailVerified) return { ok: false, error: { code: 'EMAIL_NOT_VERIFIED' } };

  const res = await joinWaitlist(database, {
    userId: viewer.id,
    raceDayId: parsed.data.raceDayId,
    standId: parsed.data.standId,
    quantity: parsed.data.quantity,
  });
  if (!res.ok) return { ok: false, error: res.error };
  return { ok: true, ...res.value, serverTime: await readServerTimeIso(database) };
}

export async function leaveWaitlistAction(rawInput: unknown): Promise<LeaveWaitlistActionResult> {
  const entryId = parseEntryId(rawInput);
  if (entryId === null) return { ok: false, error: 'INVALID_INPUT' };
  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) return { ok: false, error: 'UNAUTHENTICATED' };

  const res = await leaveWaitlist(database, { userId: viewer.id, entryId });
  if (!res.ok) return { ok: false, error: res.error };
  return { ok: true, serverTime: await readServerTimeIso(database) };
}

export async function claimWaitlistOfferAction(
  rawInput: unknown,
  localeArg?: unknown,
): Promise<ClaimWaitlistActionResult> {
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
  return { ok: true, ...(await serializeHeldOrder(database, res.value)) };
}

export async function joinWaitlistFormAction(formData: FormData): Promise<void> {
  const locale = parseLocale(formData.get('locale'));
  const slug = typeof formData.get('slug') === 'string' ? String(formData.get('slug')) : '';
  const stand = parseStandParam(formData.get('stand'));
  const baseDayPath = localizedPath(locale, `/race-days/${encodeURIComponent(slug)}`);
  const res = await joinWaitlistAction({
    raceDayId: parseFormInt(formData.get('raceDayId')),
    standId: parseFormInt(formData.get('standId')),
    quantity: parseFormInt(formData.get('quantity')),
  });
  if (res.ok) {
    redirect(`${baseDayPath}?stand=${stand}&waitlist=joined`);
  }
  if (res.error.code === 'UNAUTHENTICATED') {
    redirect(`${localizedPath(locale, '/sign-in')}?next=${encodeURIComponent(`${baseDayPath}?stand=${stand}`)}`);
  }
  if (res.error.code === 'EMAIL_NOT_VERIFIED') {
    redirect(localizedPath(locale, '/verify'));
  }
  redirect(`${baseDayPath}?stand=${stand}&waitlistError=${res.error.code}`);
}

export async function leaveWaitlistFormAction(formData: FormData): Promise<void> {
  const locale = parseLocale(formData.get('locale'));
  const slug = typeof formData.get('slug') === 'string' ? String(formData.get('slug')) : '';
  const stand = parseStandParam(formData.get('stand'));
  const baseDayPath = localizedPath(locale, `/race-days/${encodeURIComponent(slug)}`);
  const res = await leaveWaitlistAction(parseFormInt(formData.get('entryId')));
  if (!res.ok && res.error === 'UNAUTHENTICATED') {
    redirect(`${localizedPath(locale, '/sign-in')}?next=${encodeURIComponent(`${baseDayPath}?stand=${stand}`)}`);
  }
  redirect(`${baseDayPath}?stand=${stand}${res.ok ? '&waitlist=left' : `&waitlistError=${res.error}`}`);
}

export async function claimWaitlistOfferFormAction(formData: FormData): Promise<void> {
  const locale = parseLocale(formData.get('locale'));
  const slug = typeof formData.get('slug') === 'string' ? String(formData.get('slug')) : '';
  const stand = parseStandParam(formData.get('stand'));
  const baseDayPath = localizedPath(locale, `/race-days/${encodeURIComponent(slug)}`);
  const res = await claimWaitlistOfferAction({
    entryId: parseFormInt(formData.get('entryId')),
    locale,
  });
  if (res.ok) {
    redirect(localizedPath(locale, `/checkout/${res.order.code}`));
  }
  if (res.error.code === 'UNAUTHENTICATED') {
    redirect(`${localizedPath(locale, '/sign-in')}?next=${encodeURIComponent(`${baseDayPath}?stand=${stand}`)}`);
  }
  if (res.error.code === 'EMAIL_NOT_VERIFIED') {
    redirect(localizedPath(locale, '/verify'));
  }
  redirect(`${baseDayPath}?stand=${stand}&waitlistError=${res.error.code}`);
}
