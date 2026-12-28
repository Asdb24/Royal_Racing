'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { localizedPath } from '@/i18n/paths';
import { setRaceDayGateOpen } from '@/modules/admin';
import {
  makeAdminError,
  makeAdminSuccess,
  readAdminFormString,
  readAdminLocale,
  type AdminActionState,
} from './types';
import { readActionViewer } from './viewer';

const SAFE_SLUG_RE = /^[a-z0-9-]+$/i;
const MAX_PG_INT4 = 2_147_483_647;

function parsePositiveInt(raw: string): number {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return 0;
  const num = Number(trimmed);
  return Number.isSafeInteger(num) && num >= 1 && num <= MAX_PG_INT4 ? num : 0;
}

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
    if (result.error === 'UNAUTHENTICATED') {
      return makeAdminError(prev, [{ message: tShared('unauthenticated') }]);
    }
    if (result.error === 'FORBIDDEN') {
      return makeAdminError(prev, [{ message: tShared('unauthorized') }]);
    }
    return makeAdminError(prev, [{ message: t(`gateErrors.${result.error}`) }]);
  }

  if (SAFE_SLUG_RE.test(slug)) {
    revalidatePath(localizedPath(locale, `/admin/race-days/${slug}`));
  }
  revalidatePath(localizedPath(locale, '/admin/race-days'));
  revalidatePath(localizedPath(locale, '/admin/audit'));
  revalidatePath(localizedPath(locale, '/gate'));

  return makeAdminSuccess(
    prev,
    t(result.value.gateOpen ? 'gateOpenedMessage' : 'gateClosedMessage'),
    { version: result.value.version },
  );
}
