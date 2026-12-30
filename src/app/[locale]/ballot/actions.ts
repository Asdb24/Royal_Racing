'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { z } from 'zod';
import { db } from '@/db/client';
import { MAX_PG_INT4 } from '@/db/int4';
import { localizedPath } from '@/i18n/paths';
import { routing, type Locale } from '@/i18n/routing';
import { submitBallotEntry, withdrawBallotEntry } from '@/modules/ballot';
import { getViewer } from '@/modules/identity';
import type { FormErrorItem } from '@/ui/form-error';
import type { BallotActionState } from './action-types';

const SAFE_SLUG_RE = /^[a-z0-9-]+$/i;
const positiveInt4 = z.number().int().min(1).max(MAX_PG_INT4);
const quantitySchema = z.number().int().min(1).max(20);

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
  if (!/^\d+$/.test(trimmed)) return Number.NaN;
  return Number.parseInt(trimmed, 10);
}

function makeBallotError(
  prev: BallotActionState,
  errors: FormErrorItem[],
  values?: Record<string, string>,
): BallotActionState {
  const fieldErrors: Record<string, string> = {};
  for (const err of errors) {
    if (err.fieldId && !fieldErrors[err.fieldId]) {
      fieldErrors[err.fieldId] = err.message;
    }
  }
  return {
    attemptId: prev.attemptId + 1,
    status: 'error',
    errors,
    fieldErrors,
    values,
  };
}

function revalidateBallotPaths(locale: Locale, slug: string): void {
  revalidatePath(localizedPath(locale, '/ballot'));
  if (SAFE_SLUG_RE.test(slug)) {
    revalidatePath(localizedPath(locale, `/race-days/${slug}`));
  }
}

export async function submitBallotEntryAction(
  prev: BallotActionState,
  formData: FormData,
): Promise<BallotActionState> {
  const locale = readLocale(formData);
  const slug = readStr(formData, 'slug').trim();
  const standRaw = readStr(formData, 'standId');
  const quantityRaw = readStr(formData, 'quantity');
  const values = { standId: standRaw, quantity: quantityRaw };

  const [tErrors, tRaceDay] = await Promise.all([
    getTranslations({ locale, namespace: 'ballot.formErrors' }),
    getTranslations({ locale, namespace: 'ballot.raceDay' }),
  ]);

  const lotteryId = parseStrictInt(readStr(formData, 'lotteryId'));
  const standId = parseStrictInt(standRaw);
  const quantity = parseStrictInt(quantityRaw);

  const fieldErrors: FormErrorItem[] = [];
  if (!positiveInt4.safeParse(standId).success) {
    fieldErrors.push({
      fieldId: 'ballot-stand',
      fieldLabel: tRaceDay('standLabel'),
      message: tErrors('selectStand'),
    });
  }
  if (!quantitySchema.safeParse(quantity).success) {
    fieldErrors.push({
      fieldId: 'ballot-quantity',
      fieldLabel: tRaceDay('quantityLabel'),
      message: tErrors('selectQuantity'),
    });
  }
  if (fieldErrors.length > 0) return makeBallotError(prev, fieldErrors, values);
  if (!positiveInt4.safeParse(lotteryId).success) {
    return makeBallotError(prev, [{ message: tErrors('NOT_FOUND') }], values);
  }

  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) return makeBallotError(prev, [{ message: tErrors('UNAUTHENTICATED') }], values);
  if (!viewer.emailVerified) {
    return makeBallotError(prev, [{ message: tErrors('EMAIL_NOT_VERIFIED') }], values);
  }

  const result = await submitBallotEntry(database, {
    userId: viewer.id,
    lotteryId,
    standId,
    quantity,
  });
  if (!result.ok) {
    return makeBallotError(prev, [{ message: tErrors(result.error) }], values);
  }

  revalidateBallotPaths(locale, slug);
  return {
    attemptId: prev.attemptId + 1,
    status: 'success',
    message: tRaceDay('enteredStatus'),
    errors: [],
    fieldErrors: {},
  };
}

export async function withdrawBallotEntryAction(
  prev: BallotActionState,
  formData: FormData,
): Promise<BallotActionState> {
  const locale = readLocale(formData);
  const slug = readStr(formData, 'slug').trim();
  const [tErrors, tRaceDay] = await Promise.all([
    getTranslations({ locale, namespace: 'ballot.formErrors' }),
    getTranslations({ locale, namespace: 'ballot.raceDay' }),
  ]);

  const entryId = parseStrictInt(readStr(formData, 'entryId'));
  if (readStr(formData, 'confirmWithdraw') !== '1' || !positiveInt4.safeParse(entryId).success) {
    return makeBallotError(prev, [{ message: tErrors('INVALID_INPUT') }]);
  }

  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) return makeBallotError(prev, [{ message: tErrors('UNAUTHENTICATED') }]);

  const result = await withdrawBallotEntry(database, { userId: viewer.id, entryId });
  if (!result.ok) {
    return makeBallotError(prev, [{ message: tErrors(result.error) }]);
  }

  revalidateBallotPaths(locale, slug);
  return {
    attemptId: prev.attemptId + 1,
    status: 'success',
    message: tRaceDay('withdrawSuccess'),
    errors: [],
    fieldErrors: {},
  };
}
