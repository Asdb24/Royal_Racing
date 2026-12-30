'use client';

import { useEffect, useRef, type RefObject } from 'react';

export interface FocusableFormState {
  attemptId: number;
  status: 'idle' | 'error' | 'warning' | 'success';
  errors: ReadonlyArray<{ fieldId?: string; message: string }>;
}

function focusNode(target: HTMLElement | null): void {
  if (!target) return;
  if (typeof target.scrollIntoView === 'function') {
    target.scrollIntoView({ block: 'nearest' });
  }
  target.focus();
}

function findStatusBanner(origin: HTMLElement | null): HTMLElement | null {
  let node: HTMLElement | null = origin;
  while (node && node !== document.body && node !== document.documentElement) {
    const match = node.querySelector('[data-rr-form-status]');
    if (match instanceof HTMLElement) return match;
    if (node.tagName === 'MAIN') break;
    node = node.parentElement;
  }
  return null;
}

export function useBallotFormFocus(
  state: FocusableFormState,
): RefObject<HTMLDivElement | null> {
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const lastAttemptRef = useRef(0);

  useEffect(() => {
    if (state.status !== 'error' && state.status !== 'success') return;
    if (state.attemptId === lastAttemptRef.current) return;
    lastAttemptRef.current = state.attemptId;

    if (state.status === 'error') {
      focusNode(summaryRef.current);
      return;
    }

    focusNode(findStatusBanner(summaryRef.current));
  }, [state]);

  return summaryRef;
}
