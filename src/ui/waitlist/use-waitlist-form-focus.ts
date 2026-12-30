'use client';

import { useEffect, useRef, type RefObject } from 'react';
import type { WaitlistFormActionState } from './types';

function focusNode(target: HTMLElement | null): void {
  if (!target) return;
  if (typeof target.scrollIntoView === 'function') {
    target.scrollIntoView({ block: 'nearest' });
  }
  target.focus();
}

export function useWaitlistFormFocus(
  state: WaitlistFormActionState,
): RefObject<HTMLDivElement | null> {
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const lastAttemptRef = useRef(0);

  useEffect(() => {
    if (state.status !== 'error') return;
    if (state.attemptId === lastAttemptRef.current) return;
    lastAttemptRef.current = state.attemptId;
    focusNode(summaryRef.current);
  }, [state]);

  return summaryRef;
}
