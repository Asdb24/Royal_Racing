'use client';

import { usePathname as useFullPathname } from 'next/navigation';
import { useEffect, useRef, type KeyboardEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Link, usePathname } from '@/i18n/navigation';
import { ADMIN_NAV_GROUPS, type AdminNavItemSpec } from './admin-nav-groups';

export { ADMIN_NAV_GROUPS };

function isNavItemActive(pathname: string, item: AdminNavItemSpec): boolean {
  return item.exact
    ? pathname === item.href
    : pathname === item.href || pathname.startsWith(`${item.href}/`);
}

function findActiveItem(pathname: string): AdminNavItemSpec {
  for (const group of ADMIN_NAV_GROUPS) {
    for (const item of group.items) {
      if (isNavItemActive(pathname, item)) return item;
    }
  }
  return ADMIN_NAV_GROUPS[0]!.items[0]!;
}

function ChevronIcon() {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 20 20"
      fill="none"
      className="rr-admin-nav-chevron shrink-0"
    >
      <path
        d="M5 7.5L10 12.5L15 7.5"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function DesktopAdminNav({ pathname }: { pathname: string }) {
  const t = useTranslations('admin.nav');

  return (
    <nav aria-label={t('aria')} className="rr-admin-nav-desktop">
      {ADMIN_NAV_GROUPS.map((group, groupIndex) => {
        const headingId = `admin-nav-group-desktop-${group.key}`;
        return (
          <div
            key={group.key}
            className={
              groupIndex === 0
                ? 'flex flex-col gap-1'
                : 'flex flex-col gap-1 border-l border-rule pl-5'
            }
          >
            <span id={headingId} className="text-base font-semibold text-muted">
              {t(`groups.${group.key}`)}
            </span>
            <ul aria-labelledby={headingId} className="flex list-none items-center gap-4 p-0">
              {group.items.map((item) => {
                const isActive = isNavItemActive(pathname, item);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={isActive ? 'page' : undefined}
                      className={
                        isActive
                          ? 'inline-flex min-h-[44px] min-w-[44px] items-center justify-center whitespace-nowrap border-b-2 border-ink text-base font-semibold text-ink no-underline'
                          : 'inline-flex min-h-[44px] min-w-[44px] items-center justify-center whitespace-nowrap border-b-2 border-transparent text-base font-normal text-ink no-underline hover:border-field'
                      }
                    >
                      {t(item.key)}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

export function AdminNav() {
  const t = useTranslations('admin.nav');
  const pathname = usePathname() || '/admin';
  const fullPathname = useFullPathname() || '/admin';
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const summaryRef = useRef<HTMLElement>(null);
  const activeItem = findActiveItem(pathname);

  function closeMenu(restoreFocus = false): void {
    if (detailsRef.current?.open) {
      detailsRef.current.open = false;
      if (restoreFocus) summaryRef.current?.focus();
    }
  }

  useEffect(() => {
    closeMenu(false);
  }, [fullPathname]);

  useEffect(() => {
    const onHistoryChange = () => closeMenu(false);
    window.addEventListener('popstate', onHistoryChange);
    window.addEventListener('hashchange', onHistoryChange);
    return () => {
      window.removeEventListener('popstate', onHistoryChange);
      window.removeEventListener('hashchange', onHistoryChange);
    };
  }, []);

  function handleKeyDown(event: KeyboardEvent<HTMLDetailsElement>): void {
    if (event.key === 'Escape' && detailsRef.current?.open) {
      event.preventDefault();
      closeMenu(true);
    }
  }

  return (
    <div className="rr-admin-nav-shell">
      <DesktopAdminNav pathname={pathname} />

      <details ref={detailsRef} onKeyDown={handleKeyDown} className="rr-admin-nav-mobile group">
        <summary
          ref={summaryRef}
          className="flex min-h-[44px] w-full cursor-pointer list-none items-center justify-between gap-3 rounded-[6px] border border-field bg-surface px-4 py-2 text-base font-medium text-ink hover:bg-mist [&::-webkit-details-marker]:hidden"
        >
          <span>
            {t('menuPrefix')}: <strong className="font-semibold">{t(activeItem.key)}</strong>
          </span>
          <ChevronIcon />
        </summary>
        <nav aria-label={t('aria')} className="mt-3 space-y-4 rounded-[6px] border border-rule bg-surface p-4">
          {ADMIN_NAV_GROUPS.map((group) => {
            const headingId = `admin-nav-group-mobile-${group.key}`;
            return (
              <div key={group.key} className="space-y-1">
                <span id={headingId} className="block text-base font-semibold text-muted">
                  {t(`groups.${group.key}`)}
                </span>
                <ul aria-labelledby={headingId} className="flex list-none flex-col gap-0.5 p-0">
                  {group.items.map((item) => {
                    const isActive = isNavItemActive(pathname, item);
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          aria-current={isActive ? 'page' : undefined}
                          onClick={() => closeMenu(false)}
                          className={
                            isActive
                              ? 'flex min-h-[44px] items-center rounded-[4px] bg-mist px-3 text-base font-semibold text-ink no-underline border-l-2 border-ink'
                              : 'flex min-h-[44px] items-center rounded-[4px] px-3 text-base font-normal text-ink no-underline hover:bg-mist'
                          }
                        >
                          {t(item.key)}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </nav>
      </details>
    </div>
  );
}
