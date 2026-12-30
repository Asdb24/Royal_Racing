import { inArray } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { settings } from '@/db/schema';
import { BOOKING_LIMIT_BOUNDS, DEFAULT_BOOKING_LIMITS } from './limit-defaults';
import { getPhase7Limits } from './phase7-limits';
import type { BookingLimits } from './types';

const LIMIT_KEYS = [
  'hold_minutes',
  'tickets_per_day',
  'sales_close_minutes',
  'hold_extensions',
] as const;

function readIntSetting(raw: unknown, key: string, fallback: number, min: number): number {
  if (raw === undefined) {
    return fallback;
  }
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < min) {
    throw new Error(`Invalid booking setting "${key}": expected integer >= ${min}`);
  }
  return raw;
}

export async function getLimits(db: Db): Promise<BookingLimits> {
  const rows = await db
    .select({ key: settings.key, value: settings.value })
    .from(settings)
    .where(inArray(settings.key, [...LIMIT_KEYS]));

  const values = new Map<string, unknown>();
  for (const row of rows) {
    values.set(row.key, row.value);
  }

  return {
    holdMinutes: readIntSetting(
      values.get('hold_minutes'),
      'hold_minutes',
      DEFAULT_BOOKING_LIMITS.holdMinutes,
      BOOKING_LIMIT_BOUNDS.holdMinutes.min,
    ),
    ticketsPerDay: readIntSetting(
      values.get('tickets_per_day'),
      'tickets_per_day',
      DEFAULT_BOOKING_LIMITS.ticketsPerDay,
      BOOKING_LIMIT_BOUNDS.ticketsPerDay.min,
    ),
    salesCloseMinutes: readIntSetting(
      values.get('sales_close_minutes'),
      'sales_close_minutes',
      DEFAULT_BOOKING_LIMITS.salesCloseMinutes,
      BOOKING_LIMIT_BOUNDS.salesCloseMinutes.min,
    ),
    holdExtensions: readIntSetting(
      values.get('hold_extensions'),
      'hold_extensions',
      DEFAULT_BOOKING_LIMITS.holdExtensions,
      BOOKING_LIMIT_BOUNDS.holdExtensions.min,
    ),
  };
}

export async function getTransferExpiryHours(db: Db): Promise<number> {
  const limits = await getPhase7Limits(db);
  return limits.transferExpiryHours;
}

export async function getWaitlistOfferMinutes(db: Db): Promise<number> {
  const limits = await getPhase7Limits(db);
  return limits.waitlistOfferMinutes;
}
