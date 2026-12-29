'use client';

interface NavigationApiLike {
  addEventListener: (type: 'currententrychange', listener: () => void) => void;
  removeEventListener: (type: 'currententrychange', listener: () => void) => void;
}

const listeners = new Set<() => void>();

function getNavigationApi(): NavigationApiLike | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as unknown as { navigation?: NavigationApiLike }).navigation;
  if (
    candidate &&
    typeof candidate.addEventListener === 'function' &&
    typeof candidate.removeEventListener === 'function'
  ) {
    return candidate;
  }
  return null;
}

export function notifyUrlChange(): void {
  for (const listener of listeners) listener();
}

export function subscribeUrlHash(callback: () => void): () => void {
  let active = true;
  let rafId = 0;

  const notify = () => {
    if (active) callback();
  };

  const scheduleNotify = () => {
    queueMicrotask(notify);
    if (rafId) window.cancelAnimationFrame(rafId);
    rafId = window.requestAnimationFrame(() => {
      rafId = 0;
      notify();
    });
  };

  listeners.add(notify);
  const navigation = getNavigationApi();
  window.addEventListener('hashchange', notify);
  window.addEventListener('popstate', notify);
  document.addEventListener('click', scheduleNotify, { passive: true });
  document.addEventListener('submit', scheduleNotify, { passive: true });
  navigation?.addEventListener('currententrychange', notify);

  return () => {
    active = false;
    listeners.delete(notify);
    if (rafId) window.cancelAnimationFrame(rafId);
    window.removeEventListener('hashchange', notify);
    window.removeEventListener('popstate', notify);
    document.removeEventListener('click', scheduleNotify);
    document.removeEventListener('submit', scheduleNotify);
    navigation?.removeEventListener('currententrychange', notify);
  };
}

export function getUrlHashSnapshot(): string {
  return window.location.hash;
}

export function getUrlHashServerSnapshot(): string {
  return '';
}

export function getUrlQuerySnapshot(): string {
  return window.location.search.replace(/^\?/, '');
}
