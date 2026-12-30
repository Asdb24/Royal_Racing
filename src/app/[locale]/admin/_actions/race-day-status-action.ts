'use server';

import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { revalidateContentTags } from '@/lib/page-data';
import { requireActor } from '@/modules/access';
import { changeRaceDayStatus, getAdminRaceDay, type RaceDayStatus } from '@/modules/admin';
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

const VALID_STATUSES = new Set<string>(['draft', 'on_sale', 'closed', 'finished', 'cancelled']);

function readStatus(formData: FormData, name: string): RaceDayStatus {
  const raw = readAdminFormString(formData, name).trim();
  return (VALID_STATUSES.has(raw) ? raw : 'invalid') as RaceDayStatus;
}

export async function changeRaceDayStatusAction(
  prev: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.raceDayDetail' });
  const tStatus = await getTranslations({ locale, namespace: 'admin.status' });
  const viewer = await readActionViewer();
  const raceDayId = parsePositiveInt(readAdminFormString(formData, 'raceDayId'));
  const slug = readAdminFormString(formData, 'slug').trim();
  const from = readStatus(formData, 'from');
  const to = readStatus(formData, 'to');

  if (to === 'finished' && readAdminFormString(formData, 'confirmFinish') !== '1') {
    const auth = await requireActor(db(), viewer, 'admin');
    if (!auth.ok) return adminAuthError(prev, auth.error, tShared);
    return makeAdminError(prev, [{ message: t('confirmFinishBody') }]);
  }

  const result = await changeRaceDayStatus(db(), viewer, { raceDayId, from, to });
  if (!result.ok) {
    const { error } = result;
    if (isAdminAuthError(error)) {
      return adminAuthError(prev, error, tShared);
    }
    if (error === 'STALE_STATUS') {
      const latest = slug ? await getAdminRaceDay(db(), viewer, slug) : null;
      const latestValues = latest?.ok && latest.value
        ? [{ label: t('statusHeading'), value: tStatus(latest.value.status) }]
        : undefined;
      return makeAdminError(
        prev,
        [{ message: t(`errors.${error}`) }],
        { stale: true, latestValues },
      );
    }
    return makeAdminError(prev, [{ message: t(`errors.${error}`) }]);
  }

  revalidateContentTags(['races']);
  revalidateRaceDayPages(locale, slug);
  revalidateAdminPaths(locale, ['/admin/race-days', '/admin', '/admin/audit']);
  return makeAdminSuccess(prev, t('statusUpdated', { status: tStatus(result.value.status) }), {
    version: result.value.version,
  });
}
