import { useTranslations } from 'next-intl';
import type { AdminUserSummary } from '@/modules/admin';
import { UserRoleRow } from './user-role-row';

export interface UsersListProps {
  items: readonly AdminUserSummary[];
  adminCount: number;
}

export function UsersList({ items, adminCount }: UsersListProps) {
  const t = useTranslations('admin.users');

  if (items.length === 0) {
    return (
      <p className="border-y border-rule py-8 text-base text-muted">
        {t('noResults')}
      </p>
    );
  }

  return (
    <div className="border-t border-rule">
      <div
        aria-hidden="true"
        className="hidden border-b border-rule py-3 text-[0.9rem] font-semibold text-muted min-[900px]:grid min-[900px]:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_minmax(0,0.9fr)_minmax(0,1.4fr)] min-[900px]:gap-4"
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
          />
        ))}
      </ul>
    </div>
  );
}
