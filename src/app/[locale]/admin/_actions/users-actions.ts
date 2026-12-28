'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { localizedPath } from '@/i18n/paths';
import { changeRole } from '@/modules/admin';
import type { Role } from '@/modules/identity';
import {
  makeAdminError,
  makeAdminSuccess,
  readAdminFormString,
  readAdminLocale,
  type AdminActionState,
} from './types';
import { readActionViewer } from './viewer';

const VALID_ROLES = new Set<string>(['customer', 'gate', 'admin']);

export async function changeUserRoleAction(
  prev: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.users' });
  const tRoles = await getTranslations({ locale, namespace: 'admin.roles' });
  const viewer = await readActionViewer();

  const userId = readAdminFormString(formData, 'userId').trim();
  const rawRole = readAdminFormString(formData, 'role').trim();
  const role = (VALID_ROLES.has(rawRole) ? rawRole : 'invalid') as Role;

  const result = await changeRole(db(), viewer, { userId, role });
  if (!result.ok) {
    if (result.error === 'UNAUTHENTICATED') {
      return makeAdminError(prev, [{ message: tShared('unauthenticated') }], {
        values: { role: rawRole },
      });
    }
    if (result.error === 'FORBIDDEN') {
      return makeAdminError(prev, [{ message: tShared('unauthorized') }], {
        values: { role: rawRole },
      });
    }
    return makeAdminError(prev, [{ message: t(`errors.${result.error}`) }], {
      values: { role: rawRole },
    });
  }

  revalidatePath(localizedPath(locale, '/admin/users'));
  revalidatePath(localizedPath(locale, '/admin'));
  revalidatePath(localizedPath(locale, '/admin/audit'));
  return makeAdminSuccess(
    prev,
    t('roleUpdated', { name: result.value.name, role: tRoles(result.value.role) }),
    { values: { role: result.value.role } },
  );
}
