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

export function resolveScanResponseState(
  next: GateActionState,
  rawCode: string,
  scanId: string,
): { scanIdOverride: string | null; unanswered: UnansweredScan | null; code: string } {
  if (next.authError === 'RATE_LIMITED') {
    return {
      scanIdOverride: createClientScanId(),
      unanswered: { code: rawCode, scanId },
      code: rawCode,
    };
  }
  return {
    scanIdOverride: null,
    unanswered: null,
    code: shouldClearGateCode(next) ? '' : next.lastSubmittedCode,
  };
}

function finishRequest(
  runningRef: React.RefObject<AbortController | null>,
  request: AbortController,
  setPending: (value: boolean) => void,
) {
  if (runningRef.current === request) {
    runningRef.current = null;
    setPending(false);
  }
}

async function runCheckInRequest(
  input: { raceDayId: number; slug: string; gate: string; code: string; scanId: string; locale: string },
  request: AbortController,
): Promise<GateActionState> {
  if (navigator.onLine === false) throw new Error('offline');
  return sendCheckIn(input, request);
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
  const freshScanId = scanIdOverride ?? state.nextScanId;
  const currentScanId = pickScanId(code, freshScanId, unanswered);

  const submit = useCallback(async (rawCode: string, scanId: string) => {
    if (runningRef.current) return;
    const request = new AbortController();
    runningRef.current = request;
    setPending(true);
    try {
      const next = await runCheckInRequest(
        { raceDayId: stats.id, slug: stats.slug, gate: gateName, code: rawCode, scanId, locale },
        request,
      );
      if (runningRef.current !== request) return;
      const resolved = resolveScanResponseState(next, rawCode, scanId);
      setNetworkError(null);
      setClientState({ ...next, stats: next.stats ?? stats, seq: state.seq + 1 });
      setScanIdOverride(resolved.scanIdOverride);
      setUnanswered(resolved.unanswered);
      setCode(resolved.code);
      triggerGateFeedback(next.outcome?.status === 'ADMITTED' ? 'admitted' : 'rejected', { sound, vibrate });
    } catch {
      if (runningRef.current !== request) return;
      setNetworkError((prev) => ({ code: rawCode, scanId, seq: (prev?.seq ?? 0) + 1 }));
      triggerGateFeedback('network', { sound, vibrate });
    } finally {
      finishRequest(runningRef, request, setPending);
    }
  }, [gateName, locale, runningRef, sound, state.seq, stats, vibrate]);

  const submitCode = useCallback((raw: string) => {
    void submit(raw, pickScanId(raw, freshScanId, unanswered));
  }, [freshScanId, submit, unanswered]);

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
