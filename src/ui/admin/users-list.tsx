'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { changeUserRoleAction } from '@/app/[locale]/admin/_actions/users-actions';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import type { AdminUserSummary } from '@/modules/admin';
import { FormStatusBanner } from '@/ui/form-error';
import { UserRoleRow } from './user-role-row';

export interface UsersListProps {
  items: readonly AdminUserSummary[];
  adminCount: number;
  currentUserId: string;
  reloadHref?: string;
  readOnly?: boolean;
}

export function UsersList({
  items,
  adminCount,
  currentUserId,
  reloadHref = '/admin/users',
  readOnly = false,
}: UsersListProps) {
  const t = useTranslations('admin.users');
  // One state for the whole list: a changed row can leave a filtered list, its message must not.
  const [state, formAction] = useActionState(changeUserRoleAction, INITIAL_ADMIN_ACTION_STATE);

  return (
    <div className="flex flex-col gap-4">
      <FormStatusBanner
        attemptId={state.attemptId}
        message={state.status === 'success' ? state.message : undefined}
      />
      {items.length === 0 ? (
        <p className="border-y border-rule py-8 text-base text-muted">
          {t('noResults')}
        </p>
      ) : (
        <div className="border-t border-rule">
          <div
            aria-hidden="true"
            className="hidden border-b border-rule py-3 text-sm font-semibold text-muted min-[900px]:grid min-[900px]:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_minmax(0,0.9fr)_minmax(0,1.4fr)] min-[900px]:gap-4"
          >
            <span>{t('table.name')}</span>
            <span>{t('table.email')}</span>
            <span>{t('table.verification')}</span>
            <span>{t('table.role')}</span>
          </div>
          <ul className="list-none p-0">
            {items.map((user) => (
              <UserRoleRow
                key={user.id}
                user={user}
                isLastAdmin={user.role === 'admin' && adminCount <= 1}
                isSelf={user.id === currentUserId}
                reloadHref={reloadHref}
                readOnly={readOnly}
                formAction={formAction}
                state={
                  state.status !== 'success' && state.values?.userId === user.id
                    ? state
                    : INITIAL_ADMIN_ACTION_STATE
                }
              />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
