import type { GateActionState } from './types';

/** A guest is waiting, so an answer that takes longer than this counts as no answer. */
export const CHECK_IN_TIMEOUT_MS = 12_000;

export interface CheckInRequest {
  raceDayId: number;
  slug: string;
  gate: string;
  code: string;
  scanId: string;
  locale: string;
}

function isGateState(value: unknown): value is GateActionState {
  if (typeof value !== 'object' || value === null) return false;
  const { status, nextScanId } = value as Partial<GateActionState>;
  return (status === 'result' || status === 'error') && typeof nextScanId === 'string';
}

function parseRetryAfterHeader(response: Response): number | null {
  const raw = response.headers.get('retry-after')?.trim();
  if (!raw || !/^\d+$/.test(raw)) return null;
  const seconds = Number.parseInt(raw, 10);
  return Number.isSafeInteger(seconds) && seconds >= 1 ? seconds : null;
}

/** Throws when the server does not answer in time, or answers with anything but a check-in result. */
export async function sendCheckIn(
  input: CheckInRequest,
  request: AbortController,
  timeoutMs = CHECK_IN_TIMEOUT_MS,
): Promise<GateActionState> {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) body.set(key, String(value));
  const timer = setTimeout(() => request.abort(), timeoutMs);
  try {
    const response = await fetch('/api/gate/check-in', { method: 'POST', body, signal: request.signal });
    if (!response.ok && response.status !== 429) {
      throw new Error(`check-in answered ${response.status}`);
    }
    const result: unknown = await response.json();
    if (!isGateState(result)) throw new Error('check-in answered with an unknown result');
    if (response.status === 429 && (result.retryAfterSeconds === undefined || result.retryAfterSeconds === null)) {
      const headerSeconds = parseRetryAfterHeader(response);
      if (headerSeconds !== null) return { ...result, retryAfterSeconds: headerSeconds };
    }
    return result;
  } finally {
    clearTimeout(timer);
  }
}
