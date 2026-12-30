'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { z } from 'zod';
import { db } from '@/db/client';
import { MAX_PG_INT4 } from '@/db/int4';
import { localizedPath } from '@/i18n/paths';
import { routing, type Locale } from '@/i18n/routing';
import { getLimits } from '@/modules/booking';
import { getViewer } from '@/modules/identity';
import { claimWaitlistOffer, joinWaitlist, leaveWaitlist } from '@/modules/waitlist';
import type { FormErrorItem } from '@/ui/form-error';
import { formatLabel, getWaitlistLabels } from '@/ui/waitlist/labels';
import { mapWaitlistErrorMessage } from '@/ui/waitlist/format-waitlist';
import type { WaitlistFormActionState } from '@/ui/waitlist/types';

const SAFE_SLUG_RE = /^[a-z0-9-]+$/i;
const positiveInt4 = z.number().int().min(1).max(MAX_PG_INT4);

function readStr(formData: FormData, key: string): string {
  const val = formData.get(key);
  return typeof val === 'string' ? val : '';
}

function readLocale(formData: FormData): Locale {
  const raw = readStr(formData, 'locale');
  return hasLocale(routing.locales, raw) ? raw : routing.defaultLocale;
}

function parseStrictInt(raw: string): number {
  const trimmed = raw.trim();
  return /^\d+$/.test(trimmed) ? Number.parseInt(trimmed, 10) : Number.NaN;
}

function makeErrorState(
  prev: WaitlistFormActionState,
  errors: FormErrorItem[],
  opts?: { errorCode?: string; values?: { quantity?: string } },
): WaitlistFormActionState {
  const fieldErrors: Record<string, string> = {};
  for (const err of errors) {
    if (err.fieldId && !fieldErrors[err.fieldId]) {
      fieldErrors[err.fieldId] = err.message;
    }
  }
  return {
    attemptId: prev.attemptId + 1,
    status: 'error',
    errorCode: opts?.errorCode,
    errors,
    fieldErrors,
    values: opts?.values,
  };
}

function revalidateWaitlistViews(locale: Locale, slug: string): void {
  revalidatePath(localizedPath(locale, '/account'));
  revalidatePath(localizedPath(locale, '/account/waitlist'));
  if (SAFE_SLUG_RE.test(slug)) {
    revalidatePath(localizedPath(locale, `/race-days/${slug}`));
  }
}

export async function joinWaitlistStateAction(
  prev: WaitlistFormActionState,
  formData: FormData,
): Promise<WaitlistFormActionState> {
  const locale = readLocale(formData);
  const slug = readStr(formData, 'slug').trim();
  const rawQuantity = readStr(formData, 'quantity');
  const values = { quantity: rawQuantity };
  const labels = getWaitlistLabels(locale);

  const raceDayId = parseStrictInt(readStr(formData, 'raceDayId'));
  const standId = parseStrictInt(readStr(formData, 'standId'));
  const quantity = parseStrictInt(rawQuantity);
  const database = db();
  const limits = await getLimits(database);

  if (!Number.isInteger(quantity) || quantity < 1 || quantity > limits.ticketsPerDay) {
    return makeErrorState(
      prev,
      [{ fieldId: 'waitlist-quantity', fieldLabel: labels.quantityLabel, message: labels.error.INVALID_SELECTION }],
      { errorCode: 'INVALID_SELECTION', values },
    );
  }
  if (!positiveInt4.safeParse(raceDayId).success || !positiveInt4.safeParse(standId).success) {
    return makeErrorState(prev, [{ message: labels.error.INVALID_SELECTION }], { errorCode: 'INVALID_SELECTION', values });
  }

  const viewer = await getViewer(database, await headers());
  if (!viewer) {
    return makeErrorState(prev, [{ message: labels.error.UNAUTHENTICATED }], { errorCode: 'UNAUTHENTICATED', values });
  }
  if (!viewer.emailVerified) {
    return makeErrorState(prev, [{ message: labels.error.EMAIL_NOT_VERIFIED }], { errorCode: 'EMAIL_NOT_VERIFIED', values });
  }

  const res = await joinWaitlist(database, { userId: viewer.id, raceDayId, standId, quantity });
  if (!res.ok) {
    const message = mapWaitlistErrorMessage(res.error.code, labels, {
      limit: res.error.code === 'LIMIT_EXCEEDED' ? res.error.limit : undefined,
      have: res.error.code === 'LIMIT_EXCEEDED' ? res.error.have : undefined,
      isDemo: viewer.isDemo === true,
    });
    return makeErrorState(prev, [{ message }], { errorCode: res.error.code, values });
  }

  revalidateWaitlistViews(locale, slug);
  const joinedMessage = formatLabel(labels.joinedStatus, { position: res.value.position });
  return {
    attemptId: prev.attemptId + 1,
    status: 'success',
    message: joinedMessage,
    errors: [],
    fieldErrors: {},
    joinedEntry: {
      entryId: res.value.entryId,
      standId,
      quantity,
      position: res.value.position,
    },
  };
}

export async function leaveWaitlistStateAction(
  prev: WaitlistFormActionState,
  formData: FormData,
): Promise<WaitlistFormActionState> {
  const locale = readLocale(formData);
  const slug = readStr(formData, 'slug').trim();
  const entryId = parseStrictInt(readStr(formData, 'entryId'));
  const requireConfirm = readStr(formData, 'requireConfirm') === '1';
  const labels = getWaitlistLabels(locale);

  if (!positiveInt4.safeParse(entryId).success || (requireConfirm && readStr(formData, 'confirmLeave') !== '1')) {
    return makeErrorState(prev, [{ message: labels.error.INVALID_SELECTION }], { errorCode: 'INVALID_SELECTION' });
  }

  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) {
    return makeErrorState(prev, [{ message: labels.error.UNAUTHENTICATED }], { errorCode: 'UNAUTHENTICATED' });
  }

  const res = await leaveWaitlist(database, { userId: viewer.id, entryId });
  if (!res.ok) {
    const message = mapWaitlistErrorMessage(res.error, labels, { isDemo: viewer.isDemo === true });
    return makeErrorState(prev, [{ message }], { errorCode: res.error });
  }

  revalidateWaitlistViews(locale, slug);
  return {
    attemptId: prev.attemptId + 1,
    status: 'success',
    message: labels.leftStatus,
    errors: [],
    fieldErrors: {},
    leftEntryId: entryId,
  };
}

export async function claimWaitlistStateAction(
  prev: WaitlistFormActionState,
  formData: FormData,
): Promise<WaitlistFormActionState> {
  const locale = readLocale(formData);
  const slug = readStr(formData, 'slug').trim();
  const entryId = parseStrictInt(readStr(formData, 'entryId'));
  const labels = getWaitlistLabels(locale);

  if (!positiveInt4.safeParse(entryId).success) {
    return makeErrorState(prev, [{ message: labels.error.NOT_FOUND }], { errorCode: 'NOT_FOUND' });
  }

  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) {
    return makeErrorState(prev, [{ message: labels.error.UNAUTHENTICATED }], { errorCode: 'UNAUTHENTICATED' });
  }
  if (!viewer.emailVerified) {
    return makeErrorState(prev, [{ message: labels.error.EMAIL_NOT_VERIFIED }], { errorCode: 'EMAIL_NOT_VERIFIED' });
  }

  const res = await claimWaitlistOffer(database, { userId: viewer.id, entryId, locale });
  if (!res.ok) {
    const message = mapWaitlistErrorMessage(res.error.code, labels, {
      limit: res.error.code === 'LIMIT_EXCEEDED' ? res.error.limit : undefined,
      have: res.error.code === 'LIMIT_EXCEEDED' ? res.error.have : undefined,
      isDemo: viewer.isDemo === true,
    });
    return makeErrorState(prev, [{ message }], { errorCode: res.error.code });
  }

  revalidateWaitlistViews(locale, slug);
  redirect(localizedPath(locale, `/checkout/${res.value.code}`));
}
