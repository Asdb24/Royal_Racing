'use client';

import { usePathname as useFullPathname } from 'next/navigation';
import { useEffect, useRef, type KeyboardEvent } from 'react';
import { Link, usePathname } from '@/i18n/navigation';

export interface NavItem {
  href: '/season' | '/venues' | '/horses' | '/jockeys' | '/help';
  label: string;
  order: number;
}

function getTransitionTypes(
  currentOrder: number,
  targetOrder: number,
): string[] | undefined {
  if (currentOrder === targetOrder || currentOrder < 0) return undefined;
  return targetOrder > currentOrder ? ['nav-forward'] : ['nav-back'];
}

function isRouteActive(currentPath: string, href: string): boolean {
  return currentPath === href || currentPath.startsWith(`${href}/`);
}

function navLinkClasses(active: boolean, mobile: boolean): string {
  const base = mobile
    ? 'inline-flex min-h-[44px] min-w-[44px] w-fit self-start items-center border-b-2 py-2 text-base whitespace-nowrap'
    : 'inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center border-t-2 border-b-2 border-t-transparent text-base whitespace-nowrap';
  const motion =
    'transition-[border-color,color] duration-[var(--motion-fast)] ease-[var(--ease-rail)]';

  if (active) {
    return `${base} ${motion} border-b-ink font-medium text-ink`;
  }
  return `${base} ${motion} border-b-transparent font-normal text-ink hover:border-b-field`;
}

export function HeaderNav({
  items,
  mainAria,
}: {
  items: NavItem[];
  mainAria: string;
}) {
  const pathname = usePathname() || '/';
  const currentItem = items.find((item) => isRouteActive(pathname, item.href));
  const currentOrder = currentItem?.order ?? -1;

  return (
    <nav aria-label={mainAria} className="rr-desktop-nav">
      {items.map((item) => {
        const active = isRouteActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? 'page' : undefined}
            transitionTypes={getTransitionTypes(currentOrder, item.order)}
            className={navLinkClasses(active, false)}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function MobileMenu({
  items,
  menuLabel,
  mainAria,
  account,
}: {
  items: NavItem[];
  menuLabel: string;
  mainAria: string;
  account: React.ReactNode;
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const summaryRef = useRef<HTMLElement>(null);
  const pathname = usePathname() || '/';
  const fullPathname = useFullPathname() || '/';
  const currentItem = items.find((item) => isRouteActive(pathname, item.href));
  const currentOrder = currentItem?.order ?? -1;

  function closeDrawer(restoreFocus = false): void {
    if (detailsRef.current && detailsRef.current.open) {
      detailsRef.current.open = false;
      if (restoreFocus) {
        summaryRef.current?.focus();
      }
    }
  }

  useEffect(() => {
    closeDrawer(false);
  }, [fullPathname]);

  useEffect(() => {
    const onHistoryChange = () => closeDrawer(false);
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
      closeDrawer(true);
    }
  }

  return (
    <details
      ref={detailsRef}
      onKeyDown={handleKeyDown}
      className="rr-mobile-menu group"
    >
      <summary
        ref={summaryRef}
        className="rr-mobile-summary inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer list-none items-center justify-center rounded-[6px] border border-ink bg-transparent px-2.5 text-[max(16px,0.9rem)] font-medium whitespace-nowrap text-ink hover:bg-mist group-open:bg-ink group-open:text-paper group-open:hover:bg-turf group-open:hover:text-paper min-[480px]:px-[18px] min-[480px]:text-base [&::-webkit-details-marker]:hidden"
      >
        {menuLabel}
      </summary>

      <div
        onClick={(event) => {
          if ((event.target as HTMLElement).closest('a')) {
            closeDrawer(false);
          }
        }}
        className="w-full border-t border-rule pt-3 pb-2"
      >
        <nav aria-label={mainAria} className="flex flex-col gap-1">
          {items.map((item) => {
            const active = isRouteActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                transitionTypes={getTransitionTypes(currentOrder, item.order)}
                onClick={() => closeDrawer(false)}
                className={navLinkClasses(active, true)}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="mt-3 border-t border-rule pt-3">{account}</div>
      </div>
    </details>
  );
}
