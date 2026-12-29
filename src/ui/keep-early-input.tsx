'use client';

import { useLayoutEffect, useRef } from 'react';
import { captureEarlyInput } from './early-input';

/**
 * Put this inside a form. On a slow connection people fill the form in before its scripts arrive,
 * and React would put its own starting values back on the first re-render.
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
    return () => {
      cancelled = true;
    };
  }, []);

  return <span ref={marker} hidden />;
}
