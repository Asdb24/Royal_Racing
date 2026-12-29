'use client';

import { useActionState, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { changeUserRoleAction } from '@/app/[locale]/admin/_actions/users-actions';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import type { AdminUserSummary } from '@/modules/admin';
import type { Role } from '@/modules/identity';
import { SubmitButton } from '@/ui/account/submit-button';
import { inputClasses } from '@/ui/field';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { useAdminFormFocus } from './use-admin-form-focus';

export interface UserRoleRowProps {
  user: AdminUserSummary;
  isLastAdmin: boolean;
}

export function UserRoleRow({ user, isLastAdmin }: UserRoleRowProps) {
  const locale = useLocale();
  const t = useTranslations('admin.users');
  const tRoles = useTranslations('admin.roles');
  const tShared = useTranslations('admin.shared');
  const [state, formAction] = useActionState(
    changeUserRoleAction,
    INITIAL_ADMIN_ACTION_STATE,
  );
  const [role, setRole] = useState<string>(state.values?.role ?? user.role);
  const summaryRef = useAdminFormFocus(state);
  const selectId = `user-role-${user.id}`;
  const hintId = isLastAdmin
    ? `${selectId}-last-admin`
    : !user.emailVerified
      ? `${selectId}-unverified`
      : undefined;

  return (
    <li className="border-b border-rule py-5">
      <div className="grid grid-cols-1 gap-4 min-[900px]:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_minmax(0,0.9fr)_minmax(0,1.4fr)] min-[900px]:items-start">
        <div className="min-w-0">
          <p className="font-semibold text-ink break-words" dir="auto">
            {user.name}
          </p>
          <p className="mt-1 text-[0.9rem] text-muted min-[900px]:hidden break-all">
            {user.email}
          </p>
        </div>

        <p className="hidden min-w-0 break-all text-base text-ink min-[900px]:block">
          {user.email}
        </p>

        <p className="text-[0.9rem] text-ink">
          <span className="font-medium min-[900px]:sr-only">{t('table.verification')}: </span>
          {user.emailVerified ? t('verified') : t('unverified')}
        </p>

        <form action={formAction} noValidate className="flex min-w-0 flex-col gap-2">
          <KeepEarlyInput />
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="userId" value={user.id} />

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={selectId} className="sr-only">
              {t('roleSelectLabel', { name: user.name })}
            </label>
            <select
              id={selectId}
              name="role"
              value={role}
              onChange={(event) => setRole(event.target.value)}
              aria-invalid={state.status === 'error' ? true : undefined}
              aria-describedby={hintId}
              className={`${inputClasses(state.status === 'error')} w-auto min-w-[11rem] flex-1`}
            >
              {(['customer', 'gate', 'admin'] as const).map((r: Role) => (
                <option key={r} value={r}>
                  {tRoles(r)}
                </option>
              ))}
            </select>
            <SubmitButton
              label={t('saveRole')}
              pendingLabel={tShared('working')}
              variant="quiet"
              className="min-h-[48px] shrink-0"
            />
          </div>

          {hintId ? (
            <p id={hintId} className="text-[0.9rem] text-muted">
              {isLastAdmin ? t('lastAdminHint') : t('unverifiedHint')}
            </p>
          ) : null}

          <FormErrorSummary
            title={tShared('errorSummaryTitle')}
            errors={state.errors}
            summaryRef={summaryRef}
          />
          <FormStatusBanner
            message={state.status === 'success' ? state.message : undefined}
          />
        </form>
      </div>
    </li>
  );
}
