'use client';

import { startTransition, useEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { useRouter } from '@/i18n/navigation';
import { useMotionReduced } from '@/ui/motion/motion-pref';
import {
  clearMonthState,
  watchHeaderHidden,
  watchMonthHeadings,
  watchSeasonRows,
} from './season-scroll-observers';

export interface SeasonScrollSyncProps {
  venueSlugsByMonth: Record<string, string[]>;
  monthLabels: Record<string, string>;
  children: ReactNode;
}

export function SeasonScrollSync({
  venueSlugsByMonth,
  monthLabels,
  children,
}: SeasonScrollSyncProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const reduced = useMotionReduced();
  const router = useRouter();

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    if (reduced) {
      delete root.dataset.seasonMotion;
      clearMonthState(root);
      return;
    }
    const stopHeader = watchHeaderHidden(root);
    const stopMonths = watchMonthHeadings(root, venueSlugsByMonth, monthLabels);
    const stopRows = watchSeasonRows(root);
    return () => {
      stopHeader();
      stopMonths();
      stopRows();
      delete root.dataset.seasonMotion;
      clearMonthState(root);
    };
  }, [reduced, venueSlugsByMonth, monthLabels]);

  function handlePaginationClick(event: MouseEvent<HTMLDivElement>) {
    if (
      reduced ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    const link = (event.target as HTMLElement | null)?.closest('nav a[href]') as HTMLAnchorElement | null;
    if (!link || link.closest('aside')) return;
    const rawHref = link.getAttribute('href');
    if (!rawHref || !/^\/(?:(?:en|ja|vi)\/)?season(?:[?#]|$)/.test(rawHref)) return;
    const normalizedHref = rawHref.replace(/^\/(?:en|ja|vi)(?=\/season(?:[?#]|$))/, '');
    event.preventDefault();
    startTransition(() => {
      router.push(normalizedHref);
    });
  }

  return (
    <div ref={rootRef} className="rr-season-root" onClick={handlePaginationClick}>
      {children}
    </div>
  );
}
