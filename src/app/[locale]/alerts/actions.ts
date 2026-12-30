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
  type RaceAlertRow,
  type SubscribeRaceAlertError,
  type UpdateRaceAlertError,
} from '@/modules/alerts';
import { getViewer } from '@/modules/identity';

function resolveLocale(raw: FormDataEntryValue | null): Locale {
  if (typeof raw === 'string' && hasLocale(routing.locales, raw)) return raw;
  return routing.defaultLocale;
}

function readFlags(formData: FormData): RaceAlertFlags {
  return {
    notifyOnSale: formData.get('notifyOnSale') === '1' || formData.get('notifyOnSale') === 'on' || formData.get('notifyOnSale') === 'true',
    notifyDateConfirmed: formData.get('notifyDateConfirmed') === '1' || formData.get('notifyDateConfirmed') === 'on' || formData.get('notifyDateConfirmed') === 'true',
    notifyTimeChanged: formData.get('notifyTimeChanged') === '1' || formData.get('notifyTimeChanged') === 'on' || formData.get('notifyTimeChanged') === 'true',
  };
}

export async function subscribeRaceAlertAction(
  formData: FormData,
): Promise<{ ok: true; alert: RaceAlertRow } | { ok: false; error: 'UNAUTHENTICATED' | SubscribeRaceAlertError }> {
  const locale = resolveLocale(formData.get('locale'));
  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) return { ok: false, error: 'UNAUTHENTICATED' };

  const raceDayIdRaw = Number(formData.get('raceDayId'));
  const raceSeriesIdRaw = Number(formData.get('raceSeriesId'));
  const target = Number.isInteger(raceDayIdRaw) && raceDayIdRaw > 0
    ? { kind: 'race_day' as const, raceDayId: raceDayIdRaw }
    : Number.isInteger(raceSeriesIdRaw) && raceSeriesIdRaw > 0
      ? { kind: 'race_series' as const, raceSeriesId: raceSeriesIdRaw }
      : null;
  if (!target) return { ok: false, error: 'TARGET_NOT_FOUND' };

  const res = await subscribeRaceAlert(database, {
    userId: viewer.id,
    target,
    flags: readFlags(formData),
  });
  if (!res.ok) return res;
  revalidatePath(localizedPath(locale, '/account'));
  return { ok: true, alert: res.value };
}

export async function updateRaceAlertAction(
  alertId: number,
  formData: FormData,
): Promise<{ ok: true; alert: RaceAlertRow } | { ok: false; error: 'UNAUTHENTICATED' | UpdateRaceAlertError }> {
  const locale = resolveLocale(formData.get('locale'));
  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) return { ok: false, error: 'UNAUTHENTICATED' };

  const res = await updateRaceAlert(database, {
    userId: viewer.id,
    alertId,
    flags: readFlags(formData),
  });
  if (!res.ok) return res;
  revalidatePath(localizedPath(locale, '/account'));
  return { ok: true, alert: res.value };
}

export async function deleteRaceAlertAction(
  alertId: number,
  formData: FormData,
): Promise<{ ok: true } | { ok: false; error: 'UNAUTHENTICATED' | 'NOT_FOUND' }> {
  const locale = resolveLocale(formData.get('locale'));
  const database = db();
  const viewer = await getViewer(database, await headers());
  if (!viewer) return { ok: false, error: 'UNAUTHENTICATED' };

  const res = await deleteRaceAlert(database, { userId: viewer.id, alertId });
  if (!res.ok) return res;
  revalidatePath(localizedPath(locale, '/account'));
  return { ok: true };
}

export async function unsubscribeAlertByTokenAction(
  token: string,
): Promise<{ ok: true; alertId: number } | { ok: false; error: 'INVALID_TOKEN' }> {
  const database = db();
  const res = await unsubscribeByToken(database, token, env().AUTH_SECRET);
  if (!res.ok) return res;
  return { ok: true, alertId: res.value.alertId };
}
