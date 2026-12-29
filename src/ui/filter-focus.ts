'use client';

export type FilterFocusIntent =
  | { kind: 'search' }
  | { kind: 'chip'; index: number };

interface PendingFocus {
  intent: FilterFocusIntent;
  pathname: string;
  requestedAt: number;
  trigger: Element | null;
}

const MAX_WAIT_MS = 10_000;

let pending: PendingFocus | null = null;

export function requestFilterFocus(intent: FilterFocusIntent, trigger: Element | null = null): void {
  pending = { intent, pathname: window.location.pathname, requestedAt: Date.now(), trigger };
}

export function cancelFilterFocus(): void {
  pending = null;
}

function focusAndReveal(element: HTMLElement): void {
  element.focus({ preventScroll: true });
  // "nearest" leaves a visible element alone and respects scroll-padding under the sticky header.
  element.scrollIntoView({ block: 'nearest' });
}

export function focusSearchFallback(): void {
  const searchInput = document.querySelector<HTMLInputElement>('form[role="search"] input[name="q"]');
  if (searchInput) {
    focusAndReveal(searchInput);
    return;
  }
  const heading = document.querySelector<HTMLElement>('main h1');
  if (heading) {
    if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
    focusAndReveal(heading);
  }
}

/** False once the visitor has left the page, waited too long, or moved focus elsewhere. */
function stillWanted({ pathname, requestedAt, trigger }: PendingFocus): boolean {
  if (window.location.pathname !== pathname) return false;
  if (Date.now() - requestedAt > MAX_WAIT_MS) return false;
  const active = document.activeElement;
  return (
    active === null ||
    active === document.body ||
    active === document.documentElement ||
    active === trigger
  );
}

export function consumeFilterFocus(): boolean {
  const request = pending;
  pending = null;
  if (!request || !stillWanted(request)) return false;

  const { intent } = request;
  if (intent.kind === 'chip') {
    const chips = document.querySelectorAll<HTMLAnchorElement>('[data-filter-chip="1"]');
    const target = chips[Math.min(intent.index, chips.length - 1)];
    if (target) {
      focusAndReveal(target);
      return true;
    }
  }
  focusSearchFallback();
  return true;
}
