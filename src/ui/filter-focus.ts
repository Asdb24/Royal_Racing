'use client';

export type FilterFocusIntent =
  | { kind: 'search' }
  | { kind: 'chip'; index: number };

let pendingIntent: FilterFocusIntent | null = null;

export function requestFilterFocus(intent: FilterFocusIntent): void {
  pendingIntent = intent;
}

export function focusSearchFallback(): void {
  const searchInput = document.querySelector<HTMLInputElement>('form[role="search"] input[name="q"]');
  if (searchInput) {
    searchInput.focus({ preventScroll: true });
    return;
  }
  const heading = document.querySelector<HTMLElement>('main h1');
  if (heading) {
    if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
    heading.focus({ preventScroll: true });
  }
}

export function consumeFilterFocus(): boolean {
  const intent = pendingIntent;
  if (!intent) return false;
  pendingIntent = null;

  if (intent.kind === 'search') {
    focusSearchFallback();
    return true;
  }

  const chips = document.querySelectorAll<HTMLAnchorElement>('[data-filter-chip="1"]');
  if (chips.length > 0) {
    const target = chips[Math.min(intent.index, chips.length - 1)];
    if (target) {
      target.focus({ preventScroll: true });
      return true;
    }
  }
  focusSearchFallback();
  return true;
}
