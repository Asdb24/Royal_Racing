import { inArray } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { settings } from '@/db/schema';
import type { BookingLimits } from './types';

const LIMIT_KEYS = [
  'hold_minutes',
  'tickets_per_day',
  'sales_close_minutes',
  'hold_extensions',
] as const;

const DEFAULTS: Record<(typeof LIMIT_KEYS)[number], number> = {
  hold_minutes: 10,
  tickets_per_day: 6,
  sales_close_minutes: 60,
  hold_extensions: 2,
};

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
    holdMinutes: readIntSetting(values.get('hold_minutes'), 'hold_minutes', DEFAULTS.hold_minutes, 1),
    ticketsPerDay: readIntSetting(
      values.get('tickets_per_day'),
      'tickets_per_day',
      DEFAULTS.tickets_per_day,
      1,
    ),
    salesCloseMinutes: readIntSetting(
      values.get('sales_close_minutes'),
      'sales_close_minutes',
      DEFAULTS.sales_close_minutes,
      0,
    ),
    holdExtensions: readIntSetting(
      values.get('hold_extensions'),
      'hold_extensions',
      DEFAULTS.hold_extensions,
      0,
    ),
  };
}
