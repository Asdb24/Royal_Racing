import crypto from 'node:crypto';
import type { Db } from '@/db/client';
import { consumeQuotaWithWindow } from '@/modules/identity';

/** Fixed window for per-staff gate check-in scans. */
export const GATE_CHECK_IN_WINDOW_MS = 10 * 60_000;
/** Default ceiling allowing shared gate accounts high throughput without blocking staff. */
export const GATE_CHECK_IN_MAX_SCANS = 6000;

export interface GateRateLimitOptions {
  max?: number;
  windowMs?: number;
}

export interface GateQuotaResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

export async function consumeGateCheckInQuota(
  db: Db,
  staffId: string,
  opts: GateRateLimitOptions = {},
): Promise<GateQuotaResult> {
  const windowMs = opts.windowMs ?? GATE_CHECK_IN_WINDOW_MS;
  const max = opts.max ?? GATE_CHECK_IN_MAX_SCANS;
  const digest = crypto.createHash('sha256').update(staffId).digest('hex');
  const { count, retryAfterSeconds } = await consumeQuotaWithWindow(db, `gate-rl:${digest}`, windowMs);
  return { allowed: count <= max, retryAfterSeconds };
}
