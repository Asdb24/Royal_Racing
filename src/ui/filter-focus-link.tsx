'use client';

import type { ReactNode } from 'react';
import { Link } from '@/i18n/navigation';
import { requestFilterFocus, type FilterFocusIntent } from '@/ui/filter-focus';

export function FilterFocusLink({
  href,
  focusIntent,
  className,
  ariaLabel,
  chipMarker,
  onClick,
  children,
}: {
  href: string;
  focusIntent: FilterFocusIntent;
  className?: string;
  ariaLabel?: string;
  chipMarker?: boolean;
  onClick?: () => void;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      scroll={false}
      aria-label={ariaLabel}
      data-filter-chip={chipMarker ? '1' : undefined}
      onClick={(event) => {
        if (
          !event.defaultPrevented &&
          event.button === 0 &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.shiftKey &&
          !event.altKey
        ) {
          requestFilterFocus(focusIntent, event.currentTarget);
        }
        onClick?.();
      }}
      className={className}
    >
      {children}
    </Link>
  );
}
