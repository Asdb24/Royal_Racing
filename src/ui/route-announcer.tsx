'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  computeLocaleScrollTop,
  consumeHistoryNavigation,
  consumeLocaleSwitchIntent,
  ensureHistoryNavigationListener,
  getLastCommittedRoute,
  readPathScroll,
  savePathScroll,
  scrollPageTo,
  setLastCommittedRoute,
  type LocaleSwitchIntent,
} from '@/ui/scroll-memory';

type NavKind = 'locale' | 'history' | 'hash' | 'route';

function findHashTarget(): HTMLElement | null {
  const rawHash = window.location.hash;
  if (!rawHash || rawHash.length <= 1) return null;
  try {
    return document.getElementById(decodeURIComponent(rawHash.slice(1)));
  } catch {
    return null;
  }
}

function ensureFocusable(element: HTMLElement): void {
  if (!element.hasAttribute('tabindex')) element.setAttribute('tabindex', '-1');
}

function resolvePageLabel(target: HTMLElement | null, heading: HTMLElement | null): string {
  if (target && target !== heading) {
    const labelledBy = target.getAttribute('aria-labelledby');
    const sectionText = labelledBy ? document.getElementById(labelledBy)?.textContent?.trim() : '';
    if (sectionText) return sectionText;
  }
  return heading?.textContent?.trim() || document.title.split('|')[0]?.trim() || document.title.trim();
}

function currentScrollKey(): string {
  return `${window.location.pathname}${window.location.search}`;
}

function restoreScrollPosition(kind: NavKind, localeIntent: LocaleSwitchIntent | null): void {
  if (kind === 'locale') {
    const top = computeLocaleScrollTop(localeIntent);
    if (top > 0) scrollPageTo(top);
    return;
  }
  if (kind === 'history') {
    const savedY = readPathScroll(currentScrollKey());
    if (savedY !== null) scrollPageTo(savedY);
    return;
  }
  if (kind === 'route') {
    scrollPageTo(0);
  }
}

function focusHashTarget(): { target: HTMLElement; heading: HTMLElement | null } | null {
  const hashTarget = findHashTarget();
  if (!hashTarget) return null;
  ensureFocusable(hashTarget);
  hashTarget.scrollIntoView({ behavior: 'instant', block: 'start' });
  hashTarget.focus({ preventScroll: true });
  return { target: hashTarget, heading: document.querySelector<HTMLElement>('main h1') };
}

function determineTarget(
  kind: NavKind,
  localeIntent: LocaleSwitchIntent | null,
  visitorActed: boolean,
): { target: HTMLElement | null; heading: HTMLElement | null } {
  const heading = document.querySelector<HTMLElement>('main h1');
  // Moving focus now would send the next key press of somebody already at work to the heading.
  if (visitorActed && document.activeElement?.closest('main')) return { target: heading, heading };

  if (kind === 'hash' || (kind === 'locale' && window.location.hash.length > 1)) {
    const focused = focusHashTarget();
    if (focused) return focused;
  }

  restoreScrollPosition(kind, localeIntent);
  const target = heading ?? document.getElementById('main');
  if (target) {
    ensureFocusable(target);
    target.focus({ preventScroll: true });
  }
  return { target, heading };
}

/** Whether a key or pointer was used since the page with this address appeared. */
function useVisitorActed(pathname: string): React.RefObject<boolean> {
  const acted = useRef(false);
  useLayoutEffect(() => {
    acted.current = false;
    const note = () => {
      acted.current = true;
    };
    window.addEventListener('keydown', note, true);
    window.addEventListener('pointerdown', note, true);
    return () => {
      window.removeEventListener('keydown', note, true);
      window.removeEventListener('pointerdown', note, true);
    };
  }, [pathname]);
  return acted;
}

function useScrollTracker(isRestoringRef: React.MutableRefObject<boolean>): void {
  useEffect(() => {
    let timer = 0;
    const flush = () => {
      if (timer) {
        window.clearTimeout(timer);
        timer = 0;
      }
      if (!isRestoringRef.current) {
        savePathScroll(currentScrollKey(), window.scrollY);
      }
    };
    const onScroll = () => {
      if (isRestoringRef.current || timer) return;
      timer = window.setTimeout(flush, 120);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      flush();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isRestoringRef]);
}

function classifyNavigation(
  isFirst: boolean,
  pathChanged: boolean,
  hasHash: boolean,
  isHistory: boolean,
  localeIntent: LocaleSwitchIntent | null,
): NavKind | null {
  if (localeIntent) return 'locale';
  if (isFirst) return null;
  if (pathChanged) {
    if (isHistory) return 'history';
    if (hasHash) return 'hash';
    return 'route';
  }
  if (hasHash) return 'hash';
  if (isHistory) return 'history';
  return null;
}

interface PendingNavigation {
  route: string;
  hash: string;
  kind: NavKind;
  localeIntent: LocaleSwitchIntent | null;
}

export function RouteAnnouncer() {
  const pathname = usePathname();
  const t = useTranslations('announcer');
  const isRestoring = useRef(false);
  const visitorActed = useVisitorActed(pathname);
  const pendingRef = useRef<PendingNavigation | null>(null);
  const [navVersion, setNavVersion] = useState(0);
  const [announcement, setAnnouncement] = useState('');

  useScrollTracker(isRestoring);

  useEffect(() => {
    ensureHistoryNavigationListener();
    const onPopState = () => {
      isRestoring.current = true;
      setNavVersion((v) => v + 1);
    };
    const onHashChange = () => setNavVersion((v) => v + 1);
    window.addEventListener('popstate', onPopState);
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('hashchange', onHashChange);
    };
  }, []);

  useEffect(() => {
    if (window.location.pathname !== pathname) return;

    const currentRoute = currentScrollKey();
    const currentHash = window.location.hash;
    let pending = pendingRef.current;

    if (!pending || pending.route !== currentRoute || pending.hash !== currentHash) {
      const previousRoute = getLastCommittedRoute();
      const isFirst = previousRoute === null;
      const pathChanged = previousRoute !== null && previousRoute !== currentRoute;
      const localeIntent = consumeLocaleSwitchIntent(currentRoute);
      const isHistory = consumeHistoryNavigation();
      const hasHash = (navVersion > 0 || pathChanged) && currentHash.length > 1;
      setLastCommittedRoute(currentRoute);

      const kind = classifyNavigation(isFirst, pathChanged, hasHash, isHistory, localeIntent);
      if (!kind) {
        pendingRef.current = null;
        isRestoring.current = false;
        return;
      }
      pending = { route: currentRoute, hash: currentHash, kind, localeIntent };
      pendingRef.current = pending;
    }

    const { kind, localeIntent } = pending;
    isRestoring.current = kind === 'history' || kind === 'locale';
    let cancelled = false;
    let rafId = 0;
    let attempts = 0;

    const run = () => {
      if (cancelled) return;
      if (kind === 'hash' && !findHashTarget() && attempts < 10) {
        attempts += 1;
        rafId = window.requestAnimationFrame(run);
        return;
      }
      const { target, heading } = determineTarget(kind, localeIntent, visitorActed.current);
      const label = resolvePageLabel(target, heading);
      if (!label && attempts < 10) {
        attempts += 1;
        rafId = window.requestAnimationFrame(run);
        return;
      }
      pendingRef.current = null;
      window.requestAnimationFrame(() => {
        if (!cancelled) isRestoring.current = false;
      });
      if (label) {
        setAnnouncement('');
        rafId = window.requestAnimationFrame(() => {
          if (!cancelled) setAnnouncement(t('navigatedTo', { page: label }));
        });
      }
    };

    rafId = window.requestAnimationFrame(run);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [pathname, navVersion, t, visitorActed]);

  return (
    <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
      {announcement}
    </div>
  );
}
