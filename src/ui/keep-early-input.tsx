'use client';

import { useLayoutEffect, useRef } from 'react';
import { captureEarlyInput } from './early-input';
import { keepChosenOptions } from './keep-chosen-options';

/**
 * Put this inside a form. On a slow connection people fill the form in before its scripts arrive,
 * and React would put its own starting values back on the first re-render. It does the same to
 * selects, checkboxes and radios after every submit.
 */
export function KeepEarlyInput() {
  const marker = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const scope = marker.current?.parentElement;
    if (!scope) return;
    const replay = captureEarlyInput(scope);
    let cancelled = false;
    // Outside the commit, so each replayed change is rendered before the next one.
    queueMicrotask(() => {
      if (!cancelled) replay();
    });
    const form = scope.closest('form');
    const stopKeeping = form ? keepChosenOptions(form) : undefined;
    return () => {
      cancelled = true;
      stopKeeping?.();
    };
  }, []);

  return <span ref={marker} hidden />;
}
