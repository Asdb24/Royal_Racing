'use server';

import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { parseDateTimeLocalInZone } from '@/lib/ballot-datetime';
import { revalidateContentTags } from '@/lib/page-data';
import { requireActor } from '@/modules/access';
import {
  getAdminRaceDayTimezone,
  updateRaceDaySchedule,
  type UpdateRaceDayScheduleError,
} from '@/modules/admin';
import { checkDemoAdminAction } from '@/modules/demo';
import {
  adminAuthError,
  isAdminAuthError,
  parsePositiveInt,
  revalidateAdminPaths,
  revalidateRaceDayPages,
} from './form-support';
import {
  makeAdminError,
  makeAdminSuccess,
  readAdminFormString,
  readAdminLocale,
  type AdminActionState,
} from './types';
import { readActionViewer } from './viewer';

function isChecked(formData: FormData, key: string): boolean {
  const value = formData.get(key);
  return value === '1' || value === 'on' || value === 'true';
}

function readScheduleValues(formData: FormData) {
  const rawDate = readAdminFormString(formData, 'firstRaceAt').trim();
  const dateStatus = (readAdminFormString(formData, 'dateStatus') === 'tentative' ? 'tentative' : 'confirmed') as 'tentative' | 'confirmed';
  const timeEstimated = isChecked(formData, 'timeEstimated');
  const acknowledgeSoldTickets = isChecked(formData, 'acknowledgeSoldTickets');
  const note = readAdminFormString(formData, 'note');
  return {
    rawDate,
    dateStatus,
    timeEstimated,
    acknowledgeSoldTickets,
    note,
    values: {
      firstRaceAt: rawDate,
      dateStatus,
      timeEstimated: timeEstimated ? '1' : '0',
      note,
      acknowledgeSoldTickets: acknowledgeSoldTickets ? '1' : '0',
    },
  };
}

function mapScheduleError(
  prev: AdminActionState,
  error: UpdateRaceDayScheduleError,
  values: Record<string, string>,
  tShared: Awaited<ReturnType<typeof getTranslations<'admin.shared'>>>,
  t: Awaited<ReturnType<typeof getTranslations<'admin.schedule'>>>,
): AdminActionState {
  if (isAdminAuthError(error)) return adminAuthError(prev, error, tShared, values);
  if (typeof error === 'object') {
    return makeAdminError(
      prev,
      [{ fieldId: 'schedule-ack-sold', message: t('soldWarning', { count: error.soldTicketCount }) }],
      { values },
    );
  }
  const fieldByError: Partial<Record<typeof error, string>> = {
    NOTE_REQUIRED: 'schedule-note',
    NOTE_TOO_LONG: 'schedule-note',
    PAST_FIRST_RACE: 'schedule-first-race-at',
    INVALID_DATE: 'schedule-first-race-at',
    LOTTERY_ACTIVE: 'schedule-first-race-at',
  };
  return makeAdminError(
    prev,
    [{ fieldId: fieldByError[error], message: t(`errors.${error}`) }],
    { values, stale: error === 'STALE_VERSION' },
  );
}

export async function updateRaceDayScheduleAction(
  prev: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const [tShared, t] = await Promise.all([
    getTranslations({ locale, namespace: 'admin.shared' }),
    getTranslations({ locale, namespace: 'admin.schedule' }),
  ]);
  const viewer = await readActionViewer();
  const raceDayId = parsePositiveInt(readAdminFormString(formData, 'raceDayId'));
  const expectedVersion = parsePositiveInt(readAdminFormString(formData, 'version'));
  const slug = readAdminFormString(formData, 'slug').trim();
  const form = readScheduleValues(formData);
  const auth = await requireActor(db(), viewer, 'admin');
  if (!auth.ok) return adminAuthError(prev, auth.error, tShared, form.values);
  if (checkDemoAdminAction(auth.value, 'updateRaceDayScheduleAction') !== 'ALLOW') {
    return adminAuthError(prev, 'DEMO_READ_ONLY', tShared, form.values);
  }
  const tzRes = await getAdminRaceDayTimezone(db(), auth.value, raceDayId);
  if (!tzRes.ok) return adminAuthError(prev, tzRes.error, tShared, form.values);
  if (!tzRes.value) {
    return makeAdminError(prev, [{ message: t('errors.NOT_FOUND') }], { values: form.values });
  }
  const parsedDate = parseDateTimeLocalInZone(form.rawDate, tzRes.value);
  if (!parsedDate) {
    return makeAdminError(prev, [{ fieldId: 'schedule-first-race-at', message: t('errors.INVALID_DATE') }], { values: form.values });
  }
  const result = await updateRaceDaySchedule(db(), viewer, {
    raceDayId,
    expectedVersion,
    firstRaceAt: parsedDate,
    timeEstimated: form.timeEstimated,
    dateStatus: form.dateStatus,
    note: form.note,
    acknowledgeSoldTickets: form.acknowledgeSoldTickets,
  });
  if (!result.ok) {
    return mapScheduleError(prev, result.error, form.values, tShared, t);
  }
  revalidateContentTags(['races']);
  revalidateRaceDayPages(locale, slug);
  revalidateAdminPaths(locale, ['/admin/race-days', '/admin/audit']);
  return makeAdminSuccess(prev, t('savedMessage'), { values: form.values, version: result.value.version });
}
