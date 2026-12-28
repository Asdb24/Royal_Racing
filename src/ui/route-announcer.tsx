'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { LOCALE_SWITCH_FLAG } from '@/ui/storage-keys';
import {
  computeLocaleScrollTop,
  readAndClearLocaleScroll,
  readPathScroll,
  savePathScroll,
} from '@/ui/scroll-memory';

type NavKind = 'locale' | 'history' | 'hash' | 'route';

function hasLocaleSwitchFlag(): boolean {
  try {
    return window.sessionStorage.getItem(LOCALE_SWITCH_FLAG) === '1';
  } catch {
    return false;
  }
}

function clearLocaleSwitchFlag(): void {
  try {
    window.sessionStorage.removeItem(LOCALE_SWITCH_FLAG);
  } catch {
    // sessionStorage may be unavailable
  }
}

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
  return heading?.textContent?.trim() || document.title.split('—')[0]?.trim() || document.title.trim();
}

function currentScrollKey(): string {
  return `${window.location.pathname}${window.location.search}`;
}

function restoreScrollPosition(kind: NavKind): void {
  if (kind === 'locale') {
    const top = computeLocaleScrollTop(readAndClearLocaleScroll());
    if (top > 0) window.scrollTo({ top, behavior: 'instant' });
    return;
  }
  if (kind === 'history') {
    const savedY = readPathScroll(currentScrollKey());
    if (savedY !== null && Math.abs(window.scrollY - savedY) > 1) {
      window.scrollTo({ top: savedY, behavior: 'instant' });
    }
    return;
  }
  if (kind === 'route') {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
}

function determineTarget(kind: NavKind): { target: HTMLElement | null; heading: HTMLElement | null } {
  const heading = document.querySelector<HTMLElement>('main h1');
  const main = document.getElementById('main');

  if (kind === 'hash') {
    const hashTarget = findHashTarget();
    if (hashTarget) {
      ensureFocusable(hashTarget);
      hashTarget.scrollIntoView({ behavior: 'instant', block: 'start' });
      hashTarget.focus({ preventScroll: true });
      return { target: hashTarget, heading };
    }
  }

  restoreScrollPosition(kind);
  const target = heading ?? main;
  if (target) {
    ensureFocusable(target);
    target.focus({ preventScroll: true });
  }
  return { target, heading };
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
): NavKind | null {
  if (hasLocaleSwitchFlag()) return 'locale';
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

export function RouteAnnouncer() {
  const pathname = usePathname();
  const t = useTranslations('announcer');
  const isFirstRender = useRef(true);
  const previousPath = useRef(pathname);
  const isHistoryNav = useRef(false);
  const isRestoring = useRef(false);
  const [hashVersion, setHashVersion] = useState(0);
  const [announcement, setAnnouncement] = useState('');

  useScrollTracker(isRestoring);

  useEffect(() => {
    const onPopState = () => {
      isHistoryNav.current = true;
      isRestoring.current = true;
    };
    const onHashChange = () => setHashVersion((v) => v + 1);
    window.addEventListener('popstate', onPopState);
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('hashchange', onHashChange);
    };
  }, []);

  useEffect(() => {
    const isFirst = isFirstRender.current;
    const pathChanged = previousPath.current !== pathname;
    isFirstRender.current = false;
    previousPath.current = pathname;

    const hasHash = (hashVersion > 0 || pathChanged) && window.location.hash.length > 1;
    const kind = classifyNavigation(isFirst, pathChanged, hasHash, isHistoryNav.current);
    if (!kind) {
      isHistoryNav.current = false;
      isRestoring.current = false;
      return;
    }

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
      const { target, heading } = determineTarget(kind);
      const label = resolvePageLabel(target, heading);
      if (!label && attempts < 10) {
        attempts += 1;
        rafId = window.requestAnimationFrame(run);
        return;
      }
      isHistoryNav.current = false;
      if (kind === 'locale') clearLocaleSwitchFlag();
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
  }, [pathname, hashVersion, t]);

  return (
    <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
      {announcement}
    </div>
  );
}
