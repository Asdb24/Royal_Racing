'use client';

interface NavigationApiLike {
  addEventListener: (type: 'currententrychange', listener: () => void) => void;
  removeEventListener: (type: 'currententrychange', listener: () => void) => void;
}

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

export function subscribeUrlHash(callback: () => void): () => void {
  let active = true;
  let rafId = 0;

  const notify = () => {
    if (active) callback();
  };

  const onClick = () => {
    queueMicrotask(notify);
    if (rafId) window.cancelAnimationFrame(rafId);
    rafId = window.requestAnimationFrame(() => {
      rafId = 0;
      notify();
    });
  };

  const navigation = getNavigationApi();
  window.addEventListener('hashchange', notify);
  window.addEventListener('popstate', notify);
  document.addEventListener('click', onClick, { passive: true });
  navigation?.addEventListener('currententrychange', notify);

  return () => {
    active = false;
    if (rafId) window.cancelAnimationFrame(rafId);
    window.removeEventListener('hashchange', notify);
    window.removeEventListener('popstate', notify);
    document.removeEventListener('click', onClick);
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
