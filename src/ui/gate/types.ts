import type { CheckInAuthError, CheckInOutcome, GateDayStats } from '@/modules/gate';

export type GateActionState = {
  status: 'idle' | 'result' | 'error';
  outcome: CheckInOutcome | null;
  authError: CheckInAuthError | null;
  retryAfterSeconds?: number | null;
  stats: GateDayStats | null;
  nextScanId: string;
  lastSubmittedCode: string;
  lastScanId: string;
  seq: number;
};

export type GateNetworkError = {
  code: string;
  scanId: string;
  seq: number;
};
