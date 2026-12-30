'use client';

import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { captureEarlyInput } from './early-input';
import { keepChosenOptions } from './keep-chosen-options';

const neverChanges = () => () => undefined;

/**
 * Put this inside a form. On a slow connection people fill the form in before its scripts arrive,
 * and React would put its own starting values back on the first re-render. It does the same to
 * selects, checkboxes and radios after every submit.
 */
export function KeepEarlyInput() {
  const marker = useRef<HTMLSpanElement>(null);
  // React answers with the server value only while it takes over HTML the visitor could already type in.
  const hydrating = useSyncExternalStore(neverChanges, () => false, () => true);
  const [cameWithThePage] = useState(hydrating);

  useLayoutEffect(() => {
    const scope = marker.current?.parentElement;
    if (!scope) return;
    let cancelled = false;
    if (cameWithThePage) {
      const replay = captureEarlyInput(scope);
      // Outside the commit, so each replayed change is rendered before the next one.
      queueMicrotask(() => {
        if (!cancelled) replay();
      });
    }
    const form = scope.closest('form');
    const stopKeeping = form ? keepChosenOptions(form) : undefined;
    return () => {
      cancelled = true;
      stopKeeping?.();
    };
  }, [cameWithThePage]);

  return <span ref={marker} hidden />;
}
