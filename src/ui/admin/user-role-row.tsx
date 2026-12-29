'use client';

import { useActionState, useState, useSyncExternalStore } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { changeUserRoleAction } from '@/app/[locale]/admin/_actions/users-actions';
import {
  INITIAL_ADMIN_ACTION_STATE,
  type AdminActionState,
} from '@/app/[locale]/admin/_actions/types';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import type { AdminUserSummary } from '@/modules/admin';
import type { Role } from '@/modules/identity';
import { buttonClasses } from '@/ui/button';
import { inputClasses } from '@/ui/field';
import { FormErrorSummary, FormStatusBanner } from '@/ui/form-error';
import { KeepEarlyInput } from '@/ui/keep-early-input';
import { AdminStaleBox } from './admin-stale-box';
import { AdminSubmitButton } from './admin-submit-button';
import { useAdminFormFocus } from './use-admin-form-focus';

const SUBSCRIBE_NOOP = () => () => {};
const GET_CLIENT_MOUNTED = () => true;
const GET_SERVER_MOUNTED = () => false;

export interface UserRoleRowProps {
  user: AdminUserSummary;
  isLastAdmin: boolean;
  isSelf?: boolean;
  reloadHref?: string;
  action?: (prev: AdminActionState, formData: FormData) => Promise<AdminActionState>;
}

function RoleConfirmWarning({
  pendingConfirmRole,
  message,
  isDemotingAdmin,
  reloadHref,
}: {
  pendingConfirmRole: string;
  message: string;
  isDemotingAdmin: boolean;
  reloadHref: string;
}) {
  const t = useTranslations('admin.users');
  const tShared = useTranslations('admin.shared');
  const mounted = useSyncExternalStore(
    SUBSCRIBE_NOOP,
    GET_CLIENT_MOUNTED,
    GET_SERVER_MOUNTED,
  );
  const silenceLive = mounted;

  return (
    <div
      data-rr-form-warning=""
      tabIndex={-1}
      role="alert"
      aria-live={silenceLive ? 'off' : 'assertive'}
      className="flex flex-col gap-3 rounded-[6px] border-2 border-finish bg-surface p-3 text-sm text-ink"
    >
      <input type="hidden" name="confirmAdminChange" value={pendingConfirmRole} />
      <p className="font-medium text-ink">{message}</p>
      <div className="flex flex-wrap gap-2">
        <AdminSubmitButton
          label={isDemotingAdmin ? t('confirmDemoteButton') : t('confirmPromoteButton')}
          pendingLabel={tShared('working')}
          variant="danger"
        />
        <a href={reloadHref} className={buttonClasses('quiet')}>
          {t('cancelConfirmButton')}
        </a>
      </div>
    </div>
  );
}

function RoleSelectError({ id, message }: { id: string; message: string }) {
  return (
    <p id={id} className="flex items-start gap-1.5 text-sm font-medium text-finish">
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        className="mt-[0.18em] h-4 w-4 shrink-0 fill-none stroke-current"
        strokeWidth="1.75"
      >
        <path d="M8 2 1.5 13.5h13L8 2Z" strokeLinejoin="round" />
        <path d="M8 6v4" strokeLinecap="round" />
        <circle cx="8" cy="11.7" r="0.6" className="fill-current stroke-none" />
      </svg>
      <span>{message}</span>
    </p>
  );
}

export function UserRoleRow({
  user,
  isLastAdmin,
  isSelf = false,
  reloadHref,
  action,
}: UserRoleRowProps) {
  const locale = useLocale();
  const t = useTranslations('admin.users');
  const tRoles = useTranslations('admin.roles');
  const tShared = useTranslations('admin.shared');
  const [state, formAction] = useActionState(
    action ?? changeUserRoleAction,
    INITIAL_ADMIN_ACTION_STATE,
  );
  const [role, setRole] = useState<string>(state.values?.role ?? user.role);
  const [prevUserRole, setPrevUserRole] = useState<string>(user.role);
  if (user.role !== prevUserRole) {
    setPrevUserRole(user.role);
    setRole(user.role);
  }
  const summaryRef = useAdminFormFocus(state);
  const mounted = useSyncExternalStore(
    SUBSCRIBE_NOOP,
    GET_CLIENT_MOUNTED,
    GET_SERVER_MOUNTED,
  );
  const selectId = `user-role-${user.id}`;
  const selectError = state.fieldErrors[selectId];
  const hintId = isLastAdmin
    ? `${selectId}-last-admin`
    : !user.emailVerified
      ? `${selectId}-unverified`
      : undefined;
  const describedBy = [selectError ? `${selectId}-error` : null, hintId ?? null]
    .filter(Boolean)
    .join(' ') || undefined;
  const pendingConfirmRole = state.values?.pendingConfirmRole;
  const showConfirmWarning =
    state.status === 'warning' && pendingConfirmRole === role && Boolean(state.message);
  const isDemotingAdmin = user.role === 'admin' && pendingConfirmRole !== 'admin';
  const resolvedReloadHref = localizedPath(locale as Locale, reloadHref ?? '/admin/users');

  return (
    <li className="border-b border-rule py-5">
      <div className="grid grid-cols-1 gap-4 min-[900px]:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_minmax(0,0.9fr)_minmax(0,1.4fr)] min-[900px]:items-start">
        <div className="min-w-0">
          <p className="break-words font-semibold text-ink" dir="auto">
            {user.name}
            {isSelf ? (
              <span className="ml-2 inline-flex min-h-[24px] items-center rounded-[4px] border border-rule bg-mist px-2 text-sm font-medium text-ink">
                {t('youBadge')}
              </span>
            ) : null}
          </p>
          <p className="mt-1 break-all text-sm text-muted min-[900px]:hidden">
            {user.email}
          </p>
        </div>

        <p className="hidden min-w-0 break-all text-base text-ink min-[900px]:block">
          {user.email}
        </p>

        <p className="text-sm text-ink">
          <span className="font-medium min-[900px]:sr-only">{t('table.verification')}: </span>
          {user.emailVerified ? t('verified') : t('unverified')}
        </p>

        <form action={formAction} noValidate className="flex min-w-0 flex-col gap-2">
          <KeepEarlyInput />
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="userId" value={user.id} />
          <input type="hidden" name="expectedRole" value={user.role} />

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={selectId} className="sr-only">
              {t('roleSelectLabel', { name: user.name })}
            </label>
            <select
              id={selectId}
              name="role"
              value={role}
              onChange={(event) => setRole(event.target.value)}
              aria-invalid={Boolean(selectError) || undefined}
              aria-describedby={describedBy}
              className={`${inputClasses(Boolean(selectError))} w-auto min-w-[11rem] flex-1`}
            >
              {(['customer', 'gate', 'admin'] as const).map((r: Role) => (
                <option key={r} value={r}>
                  {tRoles(r)}
                </option>
              ))}
            </select>
            <AdminSubmitButton
              label={t('saveRole')}
              pendingLabel={tShared('working')}
              variant="quiet"
              className="min-h-[48px] shrink-0"
            />
          </div>

          {selectError ? <RoleSelectError id={`${selectId}-error`} message={selectError} /> : null}

          {hintId ? (
            <p id={hintId} className="text-sm text-muted">
              {isLastAdmin ? t('lastAdminHint') : t('unverifiedHint')}
            </p>
          ) : null}

          {showConfirmWarning && pendingConfirmRole && state.message ? (
            <RoleConfirmWarning
              pendingConfirmRole={pendingConfirmRole}
              message={state.message}
              isDemotingAdmin={isDemotingAdmin}
              reloadHref={resolvedReloadHref}
            />
          ) : null}

          {state.stale ? (
            <AdminStaleBox
              heading={tShared('staleHeading')}
              body={tShared('staleBody')}
              reloadHref={resolvedReloadHref}
              reloadLabel={tShared('reloadPage')}
            />
          ) : null}

          <FormErrorSummary
            title={tShared('errorSummaryTitle')}
            errors={state.errors}
            summaryRef={summaryRef}
            fieldLabels={{ [selectId]: t('roleSelectLabel', { name: user.name }) }}
          />
          {!mounted || !action ? (
            <FormStatusBanner
              message={state.status === 'success' ? state.message : undefined}
            />
          ) : null}
        </form>
      </div>
    </li>
  );
}
