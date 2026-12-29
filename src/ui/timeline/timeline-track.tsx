'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { useMotionReduced } from '@/ui/motion';
import { createManualYearHold } from './timeline-hold';
import { computeTimelineRailState } from './timeline-rail-math';
import {
  attachManualYearSync,
  attachYearBarKeyboard,
  measureYearBar,
  syncYearBarActive,
  syncYearBarChrome,
  type YearBarCache,
} from './timeline-year-bar-sync';

export interface TimelineTrackProps {
  className?: string;
  children: ReactNode;
}

function resetStaticTimeline(root: HTMLElement): void {
  const railFill = root.querySelector<HTMLElement>('[data-testid="timeline-rail-fill"]');
  const progressBar = root.querySelector<HTMLElement>('.rr-timeline-yearbar-progress');
  if (railFill) railFill.style.transform = 'scaleY(1)';
  if (progressBar) progressBar.style.transform = 'scaleX(1)';
  root.querySelectorAll<HTMLElement>('.rr-timeline-item').forEach((item) => {
    item.dataset.reached = 'true';
    item.dataset.active = 'false';
  });
  root.querySelectorAll<HTMLElement>('[data-timeline-dot="1"]').forEach((dot) => {
    dot.dataset.reached = 'true';
    dot.dataset.active = 'false';
  });
  root.querySelectorAll<HTMLElement>('.rr-timeline-item-body').forEach((body) => {
    body.dataset.ioReached = 'true';
  });
  const yearBar = root.querySelector<HTMLElement>('[data-testid="timeline-yearbar"]');
  if (yearBar) {
    yearBar.dataset.stuck = 'false';
    yearBar.dataset.headerVisible = 'false';
    yearBar.style.removeProperty('--rr-yearbar-shift');
  }
}

interface TimelineNodeSets {
  items: readonly HTMLElement[];
  dots: readonly HTMLElement[];
  bodies: readonly HTMLElement[];
}

function applyItemDelta(
  nodes: TimelineNodeSets,
  nativeRail: boolean,
  prevReached: number,
  nextReached: number,
  prevActive: number,
  nextActive: number,
): void {
  const { items, dots, bodies } = nodes;
  if (prevReached !== nextReached) {
    const start = Math.max(0, Math.min(prevReached < 0 ? 0 : prevReached, nextReached));
    const end = Math.min(items.length, Math.max(prevReached < 0 ? items.length : prevReached, nextReached));
    for (let i = start; i < end; i += 1) {
      const target = i < nextReached ? 'true' : 'false';
      const item = items[i]!;
      if (item.dataset.reached !== target) item.dataset.reached = target;
      const dot = dots[i];
      if (dot && dot.dataset.reached !== target) dot.dataset.reached = target;
      if (!nativeRail) {
        const body = bodies[i];
        if (body && body.dataset.ioReached !== target) body.dataset.ioReached = target;
      }
    }
  }
  if (prevActive !== nextActive) {
    if (prevActive >= 0) {
      if (items[prevActive]) items[prevActive]!.dataset.active = 'false';
      if (dots[prevActive]) dots[prevActive]!.dataset.active = 'false';
    }
    if (nextActive >= 0) {
      if (items[nextActive]) items[nextActive]!.dataset.active = 'true';
      if (dots[nextActive]) dots[nextActive]!.dataset.active = 'true';
    }
  }
}

function supportsNativeTimelineScope(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('animation-timeline: view()') &&
    CSS.supports('timeline-scope: --rr-tl-rail') &&
    document.documentElement.dataset.motionIo !== '1'
  );
}

export function TimelineTrack({ className, children }: TimelineTrackProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const reduced = useMotionReduced();

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const rail = root.querySelector<HTMLElement>('.rr-timeline');
    const railFill = root.querySelector<HTMLElement>('[data-testid="timeline-rail-fill"]');
    const yearBarEl = root.querySelector<HTMLElement>('[data-testid="timeline-yearbar"]');
    const progressBar = root.querySelector<HTMLElement>('.rr-timeline-yearbar-progress');
    const siteHeader = document.querySelector<HTMLElement>('.rr-site-header');
    const items = Array.from(root.querySelectorAll<HTMLElement>('.rr-timeline-item'));
    const dots = Array.from(root.querySelectorAll<HTMLElement>('[data-timeline-dot="1"]'));
    const bodies = Array.from(root.querySelectorAll<HTMLElement>('.rr-timeline-item-body'));
    const nodes: TimelineNodeSets = { items, dots, bodies };

    let barCache: YearBarCache | null = measureYearBar(yearBarEl, root);
    let lastYear: string | null = null;
    let expireResync = () => {};
    const hold = createManualYearHold(() => expireResync());

    const detachKeys = attachYearBarKeyboard(() => barCache);
    const detachManual = attachManualYearSync(yearBarEl, () => barCache, (year) => {
      lastYear = year;
      hold.start();
    });

    if (reduced || !rail) {
      resetStaticTimeline(root);
      const remeasureBar = () => {
        barCache = measureYearBar(yearBarEl, root);
      };
      const staticRo = yearBarEl ? new ResizeObserver(remeasureBar) : null;
      if (staticRo && yearBarEl) staticRo.observe(yearBarEl);
      window.addEventListener('resize', remeasureBar, { passive: true });
      return () => {
        hold.clear();
        staticRo?.disconnect();
        window.removeEventListener('resize', remeasureBar);
        detachKeys();
        detachManual();
      };
    }

    const nativeRail = supportsNativeTimelineScope();
    let railTop = 0;
    let railHeight = 0;
    let lastWidth = 0;
    let lastMeasuredHeight = 0;
    let headerHeight = 0;
    let itemOffsets: number[] = [];
    let lastProgress = -1;
    let lastReached = -1;
    let lastActive = -2;
    let lastScrollY = -1;
    let rafId = 0;

    const readHeaderHeight = () =>
      siteHeader ? Math.ceil(siteHeader.getBoundingClientRect().height) : 0;

    const measure = () => {
      const railRect = rail.getBoundingClientRect();
      railTop = railRect.top + window.scrollY;
      railHeight = railRect.height;
      lastWidth = window.innerWidth;
      lastMeasuredHeight = rail.offsetHeight;
      headerHeight = readHeaderHeight();
      itemOffsets = items.map((el) => el.getBoundingClientRect().top + window.scrollY + 34);
      barCache = measureYearBar(yearBarEl, root);
      lastScrollY = -1;
    };

    const sync = () => {
      rafId = 0;
      const scrollY = window.scrollY;
      if (scrollY === lastScrollY) return;
      lastScrollY = scrollY;

      const state = computeTimelineRailState({
        scrollY,
        viewportHeight: window.innerHeight,
        railTop,
        railHeight,
        itemOffsets,
      });

      if (!nativeRail && Math.abs(state.progress - lastProgress) > 0.004) {
        lastProgress = state.progress;
        const p = state.progress.toFixed(3);
        if (railFill) railFill.style.transform = `scaleY(${p})`;
        if (progressBar) progressBar.style.transform = `scaleX(${p})`;
      }

      if (state.reachedCount !== lastReached || state.activeIndex !== lastActive) {
        applyItemDelta(nodes, nativeRail, lastReached, state.reachedCount, lastActive, state.activeIndex);
        lastReached = state.reachedCount;
        lastActive = state.activeIndex;
      }

      if (!hold.isActive()) {
        const activeEl = state.activeIndex >= 0 ? items[state.activeIndex] : items[0];
        const nextYear = activeEl?.dataset.year ?? null;
        if (nextYear && nextYear !== lastYear) {
          lastYear = nextYear;
          syncYearBarActive(barCache, nextYear);
        }
      }

      syncYearBarChrome(barCache, siteHeader, headerHeight, scrollY);
    };

    const schedule = () => {
      if (!rafId) rafId = window.requestAnimationFrame(sync);
    };
    expireResync = () => {
      lastScrollY = -1;
      lastYear = null;
      schedule();
    };
    const onResize = () => {
      if (
        window.innerWidth !== lastWidth ||
        rail.offsetHeight !== lastMeasuredHeight ||
        readHeaderHeight() !== headerHeight
      ) {
        measure();
      }
      schedule();
    };

    measure();
    sync();
    const ro = new ResizeObserver(onResize);
    ro.observe(rail);
    if (siteHeader) ro.observe(siteHeader);
    const headerObserver = siteHeader
      ? new MutationObserver(() => syncYearBarChrome(barCache, siteHeader, headerHeight, window.scrollY))
      : null;
    if (headerObserver && siteHeader) {
      headerObserver.observe(siteHeader, { attributes: true, attributeFilter: ['data-hidden'] });
    }
    const detachHold = hold.attach();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });
    return () => {
      detachHold();
      detachKeys();
      detachManual();
      headerObserver?.disconnect();
      ro.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', onResize);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [reduced]);

  const wrapperClass = className ? `rr-timeline-track ${className}` : 'rr-timeline-track';
  return (
    <div ref={rootRef} className={wrapperClass}>
      {children}
    </div>
  );
}
