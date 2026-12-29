'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { GateDayStats } from '@/modules/gate';
import { sendCheckIn } from './check-in-request';
import { triggerGateFeedback } from './gate-feedback';
import { createClientScanId, pickScanId, shouldClearGateCode, type UnansweredScan } from './gate-helpers';
import type { GateActionState, GateNetworkError } from './types';

export interface GateScanOptions {
  serverState: GateActionState;
  initialStats: GateDayStats;
  gateName: string;
  locale: string;
  sound: boolean;
  vibrate: boolean;
}

function initialCode(state: GateActionState): string {
  return state.status !== 'idle' && !shouldClearGateCode(state) ? state.lastSubmittedCode : '';
}

function useRunningRequest() {
  const runningRef = useRef<AbortController | null>(null);
  const giveUp = useCallback(() => {
    const request = runningRef.current;
    runningRef.current = null;
    request?.abort();
  }, []);
  useEffect(() => giveUp, [giveUp]);
  return { runningRef, giveUp };
}

/** Sends scans one at a time. Closing the result while a retry runs gives that retry up. */
export function useGateScan({ serverState, initialStats, gateName, locale, sound, vibrate }: GateScanOptions) {
  const [clientState, setClientState] = useState<GateActionState | null>(null);
  const [pending, setPending] = useState(false);
  const [networkError, setNetworkError] = useState<GateNetworkError | null>(null);
  const [dismissedSeq, setDismissedSeq] = useState(0);
  const [scanIdOverride, setScanIdOverride] = useState<string | null>(null);
  const [unanswered, setUnanswered] = useState<UnansweredScan | null>(null);
  const [code, setCode] = useState(() => initialCode(serverState));
  const { runningRef, giveUp } = useRunningRequest();

  const state = clientState ?? serverState;
  const stats = state.stats ?? initialStats;
  const currentScanId = scanIdOverride ?? state.nextScanId;

  const submit = useCallback(async (rawCode: string, scanId: string) => {
    if (runningRef.current) return;
    const request = new AbortController();
    runningRef.current = request;
    setPending(true);
    try {
      if (navigator.onLine === false) throw new Error('offline');
      const next = await sendCheckIn(
        { raceDayId: stats.id, slug: stats.slug, gate: gateName, code: rawCode, scanId, locale },
        request,
      );
      if (runningRef.current !== request) return;
      setNetworkError(null);
      setClientState({ ...next, stats: next.stats ?? stats, seq: state.seq + 1 });
      setScanIdOverride(null);
      setUnanswered(null);
      setCode(shouldClearGateCode(next) ? '' : next.lastSubmittedCode);
      triggerGateFeedback(next.outcome?.status === 'ADMITTED' ? 'admitted' : 'rejected', { sound, vibrate });
    } catch {
      if (runningRef.current !== request) return;
      setNetworkError((prev) => ({ code: rawCode, scanId, seq: (prev?.seq ?? 0) + 1 }));
      triggerGateFeedback('network', { sound, vibrate });
    } finally {
      if (runningRef.current === request) {
        runningRef.current = null;
        setPending(false);
      }
    }
  }, [gateName, locale, runningRef, sound, state.seq, stats, vibrate]);

  const submitCode = useCallback((raw: string) => {
    void submit(raw, pickScanId(raw, currentScanId, unanswered));
  }, [currentScanId, submit, unanswered]);

  const retry = useCallback(() => {
    if (networkError) void submit(networkError.code, networkError.scanId);
  }, [networkError, submit]);

  const dismiss = useCallback(() => {
    if (!networkError) {
      setDismissedSeq(state.seq);
      return;
    }
    giveUp();
    setPending(false);
    setUnanswered({ code: networkError.code, scanId: networkError.scanId });
    setNetworkError(null);
    setScanIdOverride(createClientScanId());
  }, [giveUp, networkError, state.seq]);

  return { state, stats, currentScanId, code, setCode, pending, networkError, dismissedSeq, submitCode, retry, dismiss };
}
