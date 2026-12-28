'use client';

import { useEffect, useRef, type RefObject } from 'react';
import type { AdminActionState } from '@/app/[locale]/admin/_actions/types';

export function useAdminFormFocus(
  state: AdminActionState,
): RefObject<HTMLDivElement | null> {
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const lastHandledAttempt = useRef(0);

  useEffect(() => {
    if (state.status !== 'error' && state.status !== 'warning') return;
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
    }
    summaryRef.current?.focus();
  }, [state]);

  return summaryRef;
}
