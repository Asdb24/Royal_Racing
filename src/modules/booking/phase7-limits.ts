import { inArray } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { settings } from '@/db/schema';
import {
  DEFAULT_PHASE7_LIMITS,
  PHASE7_LIMIT_BOUNDS,
  PHASE7_SETTING_KEYS,
  type Phase7Limits,
} from '@/lib/phase7-settings';

export {
  DEFAULT_PHASE7_LIMITS,
  PHASE7_LIMIT_BOUNDS,
  PHASE7_SETTING_KEYS,
  type Phase7Limits,
};

const KEYS = [
  PHASE7_SETTING_KEYS.transferExpiryHours,
  PHASE7_SETTING_KEYS.waitlistOfferMinutes,
  PHASE7_SETTING_KEYS.ballotClaimHours,
  PHASE7_SETTING_KEYS.maxAlertsPerUser,
] as const;

function readBoundedInt(
  raw: unknown,
  key: string,
  fallback: number,
  bounds: { min: number; max: number },
): number {
  if (raw === undefined) {
    return fallback;
  }
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < bounds.min || raw > bounds.max) {
    throw new Error(
      `Invalid booking setting "${key}": expected integer between ${bounds.min} and ${bounds.max}`,
    );
  }
  return raw;
}

export async function getPhase7Limits(db: Db): Promise<Phase7Limits> {
  const rows = await db
    .select({ key: settings.key, value: settings.value })
    .from(settings)
    .where(inArray(settings.key, [...KEYS]));

  const values = new Map<string, unknown>();
  for (const row of rows) {
    values.set(row.key, row.value);
  }

  return {
    transferExpiryHours: readBoundedInt(
      values.get(PHASE7_SETTING_KEYS.transferExpiryHours),
      PHASE7_SETTING_KEYS.transferExpiryHours,
      DEFAULT_PHASE7_LIMITS.transferExpiryHours,
      PHASE7_LIMIT_BOUNDS.transferExpiryHours,
    ),
    waitlistOfferMinutes: readBoundedInt(
      values.get(PHASE7_SETTING_KEYS.waitlistOfferMinutes),
      PHASE7_SETTING_KEYS.waitlistOfferMinutes,
      DEFAULT_PHASE7_LIMITS.waitlistOfferMinutes,
      PHASE7_LIMIT_BOUNDS.waitlistOfferMinutes,
    ),
    ballotClaimHours: readBoundedInt(
      values.get(PHASE7_SETTING_KEYS.ballotClaimHours),
      PHASE7_SETTING_KEYS.ballotClaimHours,
      DEFAULT_PHASE7_LIMITS.ballotClaimHours,
      PHASE7_LIMIT_BOUNDS.ballotClaimHours,
    ),
    maxAlertsPerUser: readBoundedInt(
      values.get(PHASE7_SETTING_KEYS.maxAlertsPerUser),
      PHASE7_SETTING_KEYS.maxAlertsPerUser,
      DEFAULT_PHASE7_LIMITS.maxAlertsPerUser,
      PHASE7_LIMIT_BOUNDS.maxAlertsPerUser,
    ),
  };
}
