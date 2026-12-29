'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import {
  dropMismatchedRegion,
  resolveCanonicalRegion,
  type CanonicalRegionResolution,
  type RegionPair,
} from '@/lib/region-match';
import { cancelFilterFocus, consumeFilterFocus } from '@/ui/filter-focus';
import { notifyUrlChange } from '@/ui/url-hash';

export {
  dropMismatchedRegion,
  resolveCanonicalRegion,
  type CanonicalRegionResolution,
  type RegionPair,
};

export interface SyncMask {
  dirtyFields: ReadonlySet<string>;
  composingFields: ReadonlySet<string>;
}

export function applyValuesToForm(
  form: HTMLFormElement,
  values: Readonly<Record<string, string | boolean>>,
  mask: SyncMask,
): void {
  for (const el of Array.from(form.elements)) {
    const tag = el.tagName;
    if (tag !== 'INPUT' && tag !== 'SELECT') continue;
    const named = el as HTMLInputElement | HTMLSelectElement;
    const name = named.name;
    if (!name || !Object.hasOwn(values, name)) continue;
    if (mask.dirtyFields.has(name) || mask.composingFields.has(name)) continue;

    const target = values[name];
    if (tag === 'INPUT') {
      const input = named as HTMLInputElement;
      if (input.type === 'checkbox') {
        input.checked = Boolean(target);
      } else if (typeof target === 'string' && input.value !== target) {
        input.value = target;
      }
    } else if (tag === 'SELECT') {
      const select = named as HTMLSelectElement;
      select.value = typeof target === 'string' ? target : '';
      if (select.selectedIndex === -1) select.value = '';
    }
  }
}

function resolveFormElement(container: HTMLElement | null): HTMLFormElement | null {
  if (!container) return null;
  return container.tagName === 'FORM'
    ? (container as HTMLFormElement)
    : container.querySelector('form');
}

function fieldNameFromTarget(target: EventTarget | null): string | null {
  if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement) {
    return target.name || null;
  }
  return null;
}

function clearMismatchedRegionSelect(
  form: HTMLFormElement,
  countryVal: string | undefined,
  regions: readonly RegionPair[],
  dirty: Set<string>,
): void {
  for (const el of Array.from(form.elements)) {
    if (el instanceof HTMLSelectElement && el.name === 'region') {
      if (!dropMismatchedRegion(countryVal, el.value.trim() || undefined, regions)) {
        el.value = '';
        dirty.delete('region');
      }
    }
  }
}

function isNavigatingLinkClick(event: MouseEvent): boolean {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return false;
  }
  if (typeof Element === 'undefined' || !(event.target instanceof Element)) return false;
  const link = event.target.closest('a[href]');
  if (!link || link.hasAttribute('download')) return false;
  const target = link.getAttribute('target');
  if (target && target !== '_self') return false;
  const href = (link.getAttribute('href') ?? '').trim().toLowerCase();
  if (
    !href ||
    href.startsWith('#') ||
    href.startsWith('mailto:') ||
    href.startsWith('tel:') ||
    href.startsWith('javascript:')
  ) {
    return false;
  }
  return !isCurrentAddress((link as HTMLAnchorElement).href);
}

/** A link to exactly this address opens nothing new, so what was typed must stay. */
function isCurrentAddress(href: string): boolean {
  const { href: base, origin, pathname, search } = window.location;
  if (!URL.canParse(href, base)) return true;
  const target = new URL(href, base);
  return target.origin === origin && target.pathname === pathname && target.search === search;
}

function createSyncHandlers(
  containerRef: RefObject<HTMLElement | null>,
  dirtyRef: RefObject<Set<string>>,
  composingRef: RefObject<Set<string>>,
  latestValuesRef: RefObject<Readonly<Record<string, string | boolean>>>,
  regionsRef: RefObject<readonly RegionPair[] | undefined>,
) {
  return {
    onInput: (event: Event) => {
      const name = fieldNameFromTarget(event.target);
      if (name) dirtyRef.current.add(name);
    },
    onChange: (event: Event) => {
      const name = fieldNameFromTarget(event.target);
      if (name) dirtyRef.current.add(name);
      const regions = regionsRef.current;
      if (name === 'country' && regions && event.target instanceof HTMLSelectElement) {
        const form = resolveFormElement(containerRef.current);
        if (form) {
          clearMismatchedRegionSelect(form, event.target.value.trim() || undefined, regions, dirtyRef.current);
        }
      }
    },
    onCompStart: (event: Event) => {
      const name = fieldNameFromTarget(event.target);
      if (name) composingRef.current.add(name);
    },
    onCompEnd: (event: Event) => {
      const name = fieldNameFromTarget(event.target);
      if (!name) return;
      composingRef.current.delete(name);
      dirtyRef.current.add(name);
    },
    onDocClick: (event: MouseEvent) => {
      if (isNavigatingLinkClick(event)) dirtyRef.current.clear();
    },
    onFocusOut: () => composingRef.current.clear(),
    onPopState: () => {
      dirtyRef.current.clear();
      composingRef.current.clear();
    },
    onPageShow: (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      dirtyRef.current.clear();
      composingRef.current.clear();
      const form = resolveFormElement(containerRef.current);
      if (form) {
        applyValuesToForm(form, latestValuesRef.current, {
          dirtyFields: dirtyRef.current,
          composingFields: composingRef.current,
        });
      }
    },
  };
}

function attachSyncListeners(
  container: HTMLElement,
  containerRef: RefObject<HTMLElement | null>,
  dirtyRef: RefObject<Set<string>>,
  composingRef: RefObject<Set<string>>,
  latestValuesRef: RefObject<Readonly<Record<string, string | boolean>>>,
  regionsRef: RefObject<readonly RegionPair[] | undefined>,
): () => void {
  const h = createSyncHandlers(containerRef, dirtyRef, composingRef, latestValuesRef, regionsRef);
  container.addEventListener('input', h.onInput);
  container.addEventListener('change', h.onChange);
  container.addEventListener('compositionstart', h.onCompStart);
  container.addEventListener('compositionend', h.onCompEnd);
  container.addEventListener('focusout', h.onFocusOut);
  document.addEventListener('click', h.onDocClick, { passive: true, capture: true });
  window.addEventListener('popstate', h.onPopState);
  window.addEventListener('pageshow', h.onPageShow);

  return () => {
    container.removeEventListener('input', h.onInput);
    container.removeEventListener('change', h.onChange);
    container.removeEventListener('compositionstart', h.onCompStart);
    container.removeEventListener('compositionend', h.onCompEnd);
    container.removeEventListener('focusout', h.onFocusOut);
    document.removeEventListener('click', h.onDocClick, { capture: true });
    window.removeEventListener('popstate', h.onPopState);
    window.removeEventListener('pageshow', h.onPageShow);
  };
}

export interface UseFilterFormSyncOptions {
  containerRef: RefObject<HTMLElement | null>;
  values: Readonly<Record<string, string | boolean>>;
  navSignature: string;
  regions?: readonly RegionPair[];
}

export function useFilterFormSync({
  containerRef,
  values,
  navSignature,
  regions,
}: UseFilterFormSyncOptions) {
  const appliedRef = useRef(navSignature);
  const dirtyRef = useRef<Set<string>>(new Set());
  const composingRef = useRef<Set<string>>(new Set());
  const latestValuesRef = useRef(values);
  const regionsRef = useRef(regions);

  useLayoutEffect(() => {
    latestValuesRef.current = values;
    regionsRef.current = regions;
  });

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const detach = attachSyncListeners(container, containerRef, dirtyRef, composingRef, latestValuesRef, regionsRef);
    return () => {
      detach();
      cancelFilterFocus();
    };
  }, [containerRef]);

  useLayoutEffect(() => {
    notifyUrlChange();
    if (appliedRef.current === navSignature) return;
    appliedRef.current = navSignature;
    const form = resolveFormElement(containerRef.current);
    if (!form) return;
    applyValuesToForm(form, latestValuesRef.current, {
      dirtyFields: dirtyRef.current,
      composingFields: composingRef.current,
    });
    consumeFilterFocus();
  }, [containerRef, navSignature]);

  const markSubmittedAndNormalize = useCallback(
    (normalized: Readonly<Record<string, string | boolean>>) => {
      for (const name of Object.keys(normalized)) {
        if (!composingRef.current.has(name)) dirtyRef.current.delete(name);
      }
      const form = resolveFormElement(containerRef.current);
      if (form) {
        applyValuesToForm(form, normalized, {
          dirtyFields: dirtyRef.current,
          composingFields: composingRef.current,
        });
      }
    },
    [containerRef],
  );

  return { markSubmittedAndNormalize };
}
