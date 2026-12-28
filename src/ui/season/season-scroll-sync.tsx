'use client';

import { startTransition, useEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { useRouter } from '@/i18n/navigation';
import { useMotionReduced } from '@/ui/motion/motion-pref';

export interface SeasonScrollSyncProps {
  venueSlugsByMonth: Record<string, string[]>;
  monthLabels: Record<string, string>;
  children: ReactNode;
}

function clearMonthState(root: HTMLElement): void {
  delete root.dataset.activeMonth;
  root.querySelectorAll<HTMLElement>('.rr-season-month-heading').forEach((h) => delete h.dataset.monthActive);
  root.querySelectorAll<SVGElement>('[data-map-venue]').forEach((n) => delete n.dataset.monthHit);
  const caption = root.querySelector<HTMLElement>('[data-map-month-label]');
  if (caption) caption.hidden = true;
}

function applyActiveMonth(
  root: HTMLElement,
  yearMonth: string,
  venueSlugsByMonth: Record<string, string[]>,
  monthLabels: Record<string, string>,
  force = false,
): void {
  if (!force && root.dataset.activeMonth === yearMonth) return;
  root.dataset.activeMonth = yearMonth;
  root.querySelectorAll<HTMLElement>('.rr-season-month-heading').forEach((heading) => {
    const next = heading.dataset.monthHeading === yearMonth ? 'true' : 'false';
    if (heading.dataset.monthActive !== next) heading.dataset.monthActive = next;
  });

  const activeSet = new Set(venueSlugsByMonth[yearMonth] ?? []);
  root.querySelectorAll<SVGElement>('[data-map-venue]').forEach((node) => {
    const next = activeSet.has(node.dataset.mapVenue ?? '') ? 'true' : 'false';
    if (node.dataset.monthHit !== next) node.dataset.monthHit = next;
  });

  const caption = root.querySelector<HTMLElement>('[data-map-month-label]');
  if (caption) {
    const text = monthLabels[yearMonth] ?? '';
    if (caption.textContent !== text) caption.textContent = text;
    caption.hidden = text.length === 0;
  }
}

function watchHeaderHidden(root: HTMLElement): () => void {
  const header = document.querySelector<HTMLElement>('.rr-site-header');
  if (!header) return () => {};
  const sync = () => {
    if (header.dataset.hidden === 'true') root.dataset.headerHidden = 'true';
    else delete root.dataset.headerHidden;
  };
  sync();
  const mo = new MutationObserver(sync);
  mo.observe(header, { attributes: true, attributeFilter: ['data-hidden'] });
  return () => {
    mo.disconnect();
    delete root.dataset.headerHidden;
  };
}

function watchMonthHeadings(
  root: HTMLElement,
  venueSlugsByMonth: Record<string, string[]>,
  monthLabels: Record<string, string>,
): () => void {
  const sections = [...root.querySelectorAll<HTMLElement>('.rr-season-month[data-month]')];
  if (sections.length === 0) return () => {};
  const firstMonth = sections[0]?.dataset.month;
  if (firstMonth) applyActiveMonth(root, firstMonth, venueSlugsByMonth, monthLabels, true);

  const visible = new Set<string>();
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const ym = (entry.target as HTMLElement).dataset.month;
        if (!ym) continue;
        if (entry.isIntersecting) visible.add(ym);
        else visible.delete(ym);
      }
      const chosen = [...visible].sort()[0];
      if (chosen) applyActiveMonth(root, chosen, venueSlugsByMonth, monthLabels);
    },
    { rootMargin: '-18% 0px -55% 0px', threshold: 0 },
  );
  for (const sec of sections) io.observe(sec);
  return () => io.disconnect();
}

/** Above this speed (px per ms) rows appear at once: nobody can see a 220ms entrance fly past. */
const FAST_SCROLL_PX_PER_MS = 2.5;
/** On a slow device long frames hide the real speed, so the distance covered in one frame counts too. */
const FAST_SCROLL_PX_PER_FRAME = 64;
const MAX_ROW_SLOTS = 6;

function watchSeasonRows(root: HTMLElement): () => void {
  const rows = [...root.querySelectorAll<HTMLElement>('.rr-season-row[data-season-reveal="rise"]')];
  if (rows.length === 0) return () => {};
  root.dataset.seasonMotion = '1';

  const thresholdY = window.innerHeight * 0.96;
  const pending = rows.filter((row) => row.getBoundingClientRect().top >= thresholdY);
  if (pending.length === 0) return () => {};

  let lastY = window.scrollY;
  let lastTime = performance.now();
  let frameY = window.scrollY;
  let frameTravel = 0;
  const onScroll = () => {
    frameTravel = Math.abs(window.scrollY - frameY);
    frameY = window.scrollY;
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  const io = new IntersectionObserver(
    (entries) => {
      const now = performance.now();
      const speed = Math.abs(window.scrollY - lastY) / Math.max(1, now - lastTime);
      lastY = window.scrollY;
      lastTime = now;
      const isFast = speed > FAST_SCROLL_PX_PER_MS || frameTravel > FAST_SCROLL_PX_PER_FRAME;
      let slot = isFast ? MAX_ROW_SLOTS : 0;
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const row = entry.target as HTMLElement;
        if (slot < MAX_ROW_SLOTS) {
          row.style.setProperty('--rr-row-slot', String(slot));
          row.dataset.seasonVisible = '1';
        } else {
          row.dataset.seasonVisible = 'skip';
        }
        io.unobserve(row);
        slot += 1;
      }
    },
    { rootMargin: '0px 0px -4% 0px', threshold: 0.01 },
  );
  for (const row of pending) io.observe(row);
  return () => {
    window.removeEventListener('scroll', onScroll);
    io.disconnect();
  };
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
    if (reduced || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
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
