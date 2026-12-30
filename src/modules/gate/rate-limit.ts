import crypto from 'node:crypto';
import type { Db } from '@/db/client';
import { consumeQuota } from '@/modules/identity';

/** Rolling window for per-staff gate check-in scans. */
export const GATE_CHECK_IN_WINDOW_MS = 10 * 60_000;
/** Default ceiling allowing high-throughput gate entry without blocking staff. */
export const GATE_CHECK_IN_MAX_SCANS = 1800;

export interface GateRateLimitOptions {
  max?: number;
  windowMs?: number;
}

export async function consumeGateCheckInQuota(
  db: Db,
  staffId: string,
  opts: GateRateLimitOptions = {},
): Promise<boolean> {
  const windowMs = opts.windowMs ?? GATE_CHECK_IN_WINDOW_MS;
  const max = opts.max ?? GATE_CHECK_IN_MAX_SCANS;
  const digest = crypto.createHash('sha256').update(staffId).digest('hex');
  const count = await consumeQuota(db, `gate-rl:${digest}`, windowMs);
  return count <= max;
}
