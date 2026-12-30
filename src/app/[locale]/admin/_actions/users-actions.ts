'use server';

import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { requireActor } from '@/modules/access';
import { changeRole, checkRoleChange, readUserRole, type ChangeRoleError } from '@/modules/admin';
import { checkDemoAdminAction } from '@/modules/demo';
import type { Role } from '@/modules/identity';
import { adminAuthError, isAdminAuthError, revalidateAdminPaths } from './form-support';
import {
  makeAdminError,
  makeAdminSuccess,
  makeAdminWarning,
  readAdminFormString,
  readAdminLocale,
  type AdminActionState,
} from './types';
import { readActionViewer } from './viewer';

const VALID_ROLES = new Set<string>(['customer', 'gate', 'admin']);

function isRole(raw: string): raw is Role {
  return VALID_ROLES.has(raw);
}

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
  const rawExpected = readAdminFormString(formData, 'expectedRole').trim();
  const confirmed = readAdminFormString(formData, 'confirmAdminChange').trim() === rawRole;
  const expectedRole = isRole(rawExpected) ? rawExpected : undefined;

  const auth = await requireActor(db(), viewer, 'admin');
  if (!auth.ok) return adminAuthError(prev, auth.error, tShared, { userId, role: rawRole });
  if (checkDemoAdminAction(auth.value, 'changeUserRoleAction') !== 'ALLOW') {
    return adminAuthError(prev, 'DEMO_READ_ONLY', tShared, { userId, role: rawRole });
  }

  const refuse = async (error: ChangeRoleError | 'DEMO_READ_ONLY'): Promise<AdminActionState> => {
    const values = { userId, role: rawRole };
    if (isAdminAuthError(error)) {
      return adminAuthError(prev, error, tShared, values);
    }
    const stale = error === 'ROLE_CHANGED';
    const current = stale ? await readUserRole(db(), viewer, userId) : null;
    const latestValues = current ? [{ label: t('table.role'), value: tRoles(current) }] : undefined;
    const item = { fieldId: `user-role-${userId}`, message: t(`errors.${error}`) };
    return makeAdminError(prev, [item], { values, stale, latestValues });
  };

  // Giving or taking away admin rights is asked twice, but only when it can succeed.
  const touchesAdmin = rawRole === 'admin' || expectedRole === 'admin';
  if (isRole(rawRole) && expectedRole && rawRole !== expectedRole && touchesAdmin && !confirmed) {
    const check = await checkRoleChange(db(), viewer, { userId, role: rawRole, expectedRole });
    if (!check.ok) return refuse(check.error);
    const message =
      rawRole === 'admin'
        ? t('confirmPromoteAdmin')
        : t(check.value.isSelf ? 'confirmDemoteSelf' : 'confirmDemoteAdmin', {
            role: tRoles(rawRole),
          });
    return makeAdminWarning(prev, message, {
      values: { userId, role: rawRole, pendingConfirmRole: rawRole },
    });
  }

  const role = (isRole(rawRole) ? rawRole : 'invalid') as Role;
  const result = await changeRole(db(), viewer, { userId, role, expectedRole });
  if (!result.ok) return refuse(result.error);
  revalidateAdminPaths(locale, ['/admin/users', '/admin', '/admin/audit']);
  const { name, role: newRole } = result.value;
  return makeAdminSuccess(prev, t('roleUpdated', { name, role: tRoles(newRole) }), {
    values: { userId, role: newRole },
  });
}
