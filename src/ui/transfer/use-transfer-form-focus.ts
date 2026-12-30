'use client';

import { useEffect, useRef, type RefObject } from 'react';
import type { TransferFormState } from '@/app/[locale]/tickets/transfer-action-types';

export function useTransferFormFocus(
  state: TransferFormState,
): RefObject<HTMLDivElement | null> {
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const lastAttempt = useRef(0);

  useEffect(() => {
    if (state.status !== 'error') return;
    if (state.attemptId === lastAttempt.current) return;
    lastAttempt.current = state.attemptId;
    const node = summaryRef.current;
    if (!node) return;
    if (typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'nearest' });
    }
    node.focus();
  }, [state]);

  return summaryRef;
}
