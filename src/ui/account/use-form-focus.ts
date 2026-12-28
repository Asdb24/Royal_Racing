'use client';

import { useEffect, useRef, type RefObject } from 'react';
import type { AccountActionState } from '@/app/[locale]/(account)/_actions/types';

export function useFormFocus(
  state: AccountActionState,
): RefObject<HTMLDivElement | null> {
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const lastHandledAttempt = useRef(0);

  useEffect(() => {
    if (state.status !== 'error') return;
    if (state.attemptId === lastHandledAttempt.current) return;
    lastHandledAttempt.current = state.attemptId;

    const firstFieldId = state.errors.find((item) => item.fieldId)?.fieldId;
    if (firstFieldId) {
      const target = document.getElementById(firstFieldId);
      if (target instanceof HTMLElement) {
        target.focus();
        return;
      }
    }
    summaryRef.current?.focus();
  }, [state]);

  return summaryRef;
}
