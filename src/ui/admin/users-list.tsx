'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { changeUserRoleAction } from '@/app/[locale]/admin/_actions/users-actions';
import type { AdminActionState } from '@/app/[locale]/admin/_actions/types';
import type { AdminUserSummary } from '@/modules/admin';
import { FormStatusBanner } from '@/ui/form-error';
import { UserRoleRow } from './user-role-row';

export interface UsersListProps {
  items: readonly AdminUserSummary[];
  adminCount: number;
  currentUserId: string;
  reloadHref?: string;
}

export function UsersList({
  items,
  adminCount,
  currentUserId,
  reloadHref = '/admin/users',
}: UsersListProps) {
  const t = useTranslations('admin.users');
  const statusRef = useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState<{ seq: number; message?: string }>({ seq: 0 });
  const lastFocusedSeqRef = useRef(0);

  const handleAction = useCallback(
    async (prev: AdminActionState, formData: FormData): Promise<AdminActionState> => {
      const next = await changeUserRoleAction(prev, formData);
      if (next.status === 'success' && next.message) {
        setStatus((cur) => ({ seq: cur.seq + 1, message: next.message }));
      }
      return next;
    },
    [],
  );

  useEffect(() => {
    if (!status.message || status.seq === lastFocusedSeqRef.current) return;
    lastFocusedSeqRef.current = status.seq;
    const node = statusRef.current;
    if (node) {
      if (typeof node.scrollIntoView === 'function') {
        node.scrollIntoView({ block: 'nearest' });
      }
      node.focus();
    }
  }, [status]);

  return (
    <div className="flex flex-col gap-4">
      <FormStatusBanner bannerRef={statusRef} message={status.message} />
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
                action={handleAction}
              />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
