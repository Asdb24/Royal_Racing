'use server';

import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { setRaceDayGateOpen } from '@/modules/admin';
import {
  adminAuthError,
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

export async function toggleRaceDayGateAction(
  prev: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.raceDayDetail' });
  const viewer = await readActionViewer();

  const raceDayId = parsePositiveInt(readAdminFormString(formData, 'raceDayId'));
  const slug = readAdminFormString(formData, 'slug').trim();
  const gateOpen = readAdminFormString(formData, 'gateOpen') === 'true';

  const result = await setRaceDayGateOpen(db(), viewer, { raceDayId, gateOpen });
  if (!result.ok) {
    if (result.error === 'UNAUTHENTICATED' || result.error === 'FORBIDDEN') {
      return adminAuthError(prev, result.error, tShared);
    }
    return makeAdminError(prev, [{ message: t(`gateErrors.${result.error}`) }]);
  }

  revalidateRaceDayPages(locale, slug);
  revalidateAdminPaths(locale, ['/admin/race-days', '/admin/audit', '/gate']);
  return makeAdminSuccess(
    prev,
    t(result.value.gateOpen ? 'gateOpenedMessage' : 'gateClosedMessage'),
    { version: result.value.version },
  );
}
