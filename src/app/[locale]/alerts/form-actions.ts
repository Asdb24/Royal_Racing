'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { hasLocale } from 'next-intl';
import { db } from '@/db/client';
import { env } from '@/env';
import { localizedPath } from '@/i18n/paths';
import { routing, type Locale } from '@/i18n/routing';
import {
  deleteRaceAlert,
  subscribeRaceAlert,
  unsubscribeByToken,
  updateRaceAlert,
  type RaceAlertFlags,
} from '@/modules/alerts';
import { getViewer } from '@/modules/identity';
import type { AlertFormState } from './action-types';

function resolveLocale(raw: FormDataEntryValue | null): Locale {
  return typeof raw === 'string' && hasLocale(routing.locales, raw) ? raw : routing.defaultLocale;
}

function readFlags(formData: FormData): RaceAlertFlags {
  const checked = (key: string) => {
    const v = formData.get(key);
    return v === '1' || v === 'on' || v === 'true';
  };
  return {
    notifyOnSale: checked('notifyOnSale'),
    notifyDateConfirmed: checked('notifyDateConfirmed'),
    notifyTimeChanged: checked('notifyTimeChanged'),
  };
}

function revalidateSafeReturnPath(locale: Locale, raw: FormDataEntryValue | null): void {
  revalidatePath(localizedPath(locale, '/account'));
  const path = typeof raw === 'string' ? raw.trim() : '';
  if (path.startsWith('/') && !path.startsWith('//') && !path.includes('\\')) {
    revalidatePath(path);
  }
}

export async function subscribeRaceAlertFormAction(
  prev: AlertFormState,
  formData: FormData,
): Promise<AlertFormState> {
  const locale = resolveLocale(formData.get('locale'));
  const flags = readFlags(formData);
  const viewer = await getViewer(db(), await headers());
  if (!viewer) return { attemptId: prev.attemptId + 1, status: 'error', errorCode: 'UNAUTHENTICATED', alertId: prev.alertId, flags };

  const raceDayId = Number(formData.get('raceDayId'));
  const raceSeriesId = Number(formData.get('raceSeriesId'));
  const target =
    Number.isInteger(raceDayId) && raceDayId > 0
      ? { kind: 'race_day' as const, raceDayId }
      : Number.isInteger(raceSeriesId) && raceSeriesId > 0
        ? { kind: 'race_series' as const, raceSeriesId }
        : null;
  if (!target) {
    return { attemptId: prev.attemptId + 1, status: 'error', errorCode: 'TARGET_NOT_FOUND', alertId: prev.alertId, flags };
  }
  const res = await subscribeRaceAlert(db(), { userId: viewer.id, target, flags });
  if (!res.ok) {
    return { attemptId: prev.attemptId + 1, status: 'error', errorCode: res.error, alertId: prev.alertId, flags };
  }
  revalidateSafeReturnPath(locale, formData.get('returnPath'));
  return { attemptId: prev.attemptId + 1, status: 'saved', errorCode: null, alertId: res.value.id, flags };
}

export async function updateRaceAlertFormAction(
  prev: AlertFormState,
  formData: FormData,
): Promise<AlertFormState> {
  const locale = resolveLocale(formData.get('locale'));
  const flags = readFlags(formData);
  const alertId = Number(formData.get('alertId'));
  const viewer = await getViewer(db(), await headers());
  if (!viewer) return { attemptId: prev.attemptId + 1, status: 'error', errorCode: 'UNAUTHENTICATED', alertId: prev.alertId, flags };
  const res = await updateRaceAlert(db(), { userId: viewer.id, alertId, flags });
  if (!res.ok) {
    return { attemptId: prev.attemptId + 1, status: 'error', errorCode: res.error, alertId: prev.alertId, flags };
  }
  revalidateSafeReturnPath(locale, formData.get('returnPath'));
  return { attemptId: prev.attemptId + 1, status: 'saved', errorCode: null, alertId: res.value.id, flags };
}

export async function deleteRaceAlertFormAction(
  prev: AlertFormState,
  formData: FormData,
): Promise<AlertFormState> {
  const locale = resolveLocale(formData.get('locale'));
  const alertId = Number(formData.get('alertId'));
  const viewer = await getViewer(db(), await headers());
  if (!viewer) return { attemptId: prev.attemptId + 1, status: 'error', errorCode: 'UNAUTHENTICATED', alertId: prev.alertId, flags: prev.flags };
  const res = await deleteRaceAlert(db(), { userId: viewer.id, alertId });
  if (!res.ok) {
    return { attemptId: prev.attemptId + 1, status: 'error', errorCode: res.error, alertId: prev.alertId, flags: prev.flags };
  }
  revalidateSafeReturnPath(locale, formData.get('returnPath'));
  return { attemptId: prev.attemptId + 1, status: 'removed', errorCode: null, alertId: null, flags: prev.flags };
}

/** The save and remove buttons share one state, so the newest answer is always the one shown. */
export async function remindMeFormAction(
  prev: AlertFormState,
  formData: FormData,
): Promise<AlertFormState> {
  return formData.get('intent') === 'remove'
    ? deleteRaceAlertFormAction(prev, formData)
    : subscribeRaceAlertFormAction(prev, formData);
}

export async function unsubscribeAlertFormAction(
  prev: AlertFormState,
  formData: FormData,
): Promise<AlertFormState> {
  const token = String(formData.get('token') ?? '').trim();
  if (!token) {
    return { attemptId: prev.attemptId + 1, status: 'error', errorCode: 'INVALID_TOKEN', alertId: null, flags: prev.flags };
  }
  const res = await unsubscribeByToken(db(), token, env().AUTH_SECRET);
  if (!res.ok) {
    return { attemptId: prev.attemptId + 1, status: 'error', errorCode: 'INVALID_TOKEN', alertId: null, flags: prev.flags };
  }
  return { attemptId: prev.attemptId + 1, status: 'removed', errorCode: null, alertId: res.value.alertId, flags: prev.flags };
}
