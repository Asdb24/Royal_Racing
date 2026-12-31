import { isDemoMode } from '@/env';

export interface DemoAccountStatusInput {
  isDemo?: boolean | null;
  demoExpiresAt?: Date | string | null;
}

/**
 * Returns true for real accounts, and for demo accounts only while DEMO_MODE is enabled
 * and `demoExpiresAt` is strictly in the future relative to `now` (prefer DB `clock_timestamp()`
 * inside transactions).
 */
export function isDemoAccountActive(
  account: DemoAccountStatusInput,
  now: Date | string | number = Date.now(),
): boolean {
  if (!account.isDemo) return true;
  if (!isDemoMode()) return false;
  if (!account.demoExpiresAt) return false;
  const expiresMs =
    account.demoExpiresAt instanceof Date
      ? account.demoExpiresAt.getTime()
      : new Date(account.demoExpiresAt).getTime();
  const nowMs = now instanceof Date ? now.getTime() : typeof now === 'number' ? now : new Date(now).getTime();
  return Number.isFinite(expiresMs) && Number.isFinite(nowMs) && expiresMs > nowMs;
}
