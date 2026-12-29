'use client';

import { useTranslations } from 'next-intl';
import { Link, usePathname } from '@/i18n/navigation';

const NAV_ITEMS = [
  { href: '/admin', key: 'overview', exact: true },
  { href: '/admin/race-days', key: 'raceDays', exact: false },
  { href: '/admin/orders', key: 'orders', exact: false },
  { href: '/admin/venues', key: 'venues', exact: false },
  { href: '/admin/horses', key: 'horses', exact: false },
  { href: '/admin/jockeys', key: 'jockeys', exact: false },
  { href: '/admin/import', key: 'import', exact: true },
  { href: '/admin/recovery', key: 'recovery', exact: true },
  { href: '/admin/settings', key: 'settings', exact: true },
  { href: '/admin/users', key: 'users', exact: true },
  { href: '/admin/audit', key: 'audit', exact: true },
] as const;

export function AdminNav() {
  const t = useTranslations('admin.nav');
  const pathname = usePathname();

  return (
    <nav
      aria-label={t('aria')}
      className="flex flex-wrap items-center gap-2 border-b border-rule pb-4"
    >
      {NAV_ITEMS.map((item) => {
        const isActive = item.exact
          ? pathname === item.href
          : pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={isActive ? 'page' : undefined}
            className={
              isActive
                ? 'inline-flex min-h-[44px] items-center rounded-[6px] border border-ink bg-ink px-4 text-base font-medium text-paper no-underline'
                : 'inline-flex min-h-[44px] items-center rounded-[6px] border border-field bg-surface px-4 text-base font-medium text-ink no-underline hover:bg-mist'
            }
          >
            {t(item.key)}
          </Link>
        );
      })}
    </nav>
  );
}
