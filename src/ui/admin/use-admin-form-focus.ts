'use client';

import { useEffect, useRef, type RefObject } from 'react';
import type { AdminActionState } from '@/app/[locale]/admin/_actions/types';

function focusElement(target: HTMLElement | null): void {
  if (!target) return;
  if (typeof target.scrollIntoView === 'function') {
    target.scrollIntoView({ block: 'nearest' });
  }
  target.focus();
}

function findNearbyElement(
  origin: HTMLElement | null,
  selector: string,
): HTMLElement | null {
  let node: HTMLElement | null = origin;
  while (node && node !== document.body && node !== document.documentElement) {
    const match = node.querySelector(selector);
    if (match instanceof HTMLElement) return match;
    if (node.tagName === 'MAIN') break;
    node = node.parentElement;
  }
  return null;
}

export function useAdminFormFocus(
  state: AdminActionState,
): RefObject<HTMLDivElement | null> {
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const lastHandledAttempt = useRef(0);

  useEffect(() => {
    if (
      state.status !== 'error' &&
      state.status !== 'warning' &&
      state.status !== 'success'
    ) {
      return;
    }
    if (state.attemptId === lastHandledAttempt.current) return;
    lastHandledAttempt.current = state.attemptId;

    if (state.status === 'error') {
      const firstFieldId = state.errors.find((item) => item.fieldId)?.fieldId;
      if (firstFieldId) {
        const target = document.getElementById(firstFieldId);
        if (target instanceof HTMLElement) {
          target.focus();
          return;
        }
      }
      summaryRef.current?.focus();
      return;
    }

    if (state.status === 'warning') {
      const warningEl = findNearbyElement(summaryRef.current, '[data-rr-form-warning]');
      focusElement(warningEl ?? summaryRef.current);
      return;
    }

    const statusEl = findNearbyElement(summaryRef.current, '[data-rr-form-status]');
    focusElement(statusEl);
  }, [state]);

  return summaryRef;
}
