import { sql } from 'drizzle-orm';

export const BATCH_SIZE = 250;

export function chunks<T>(items: readonly T[], size = BATCH_SIZE): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    result.push(items.slice(i, i + size));
  }
  return result;
}

export function defaultOpeningTime(country: 'US' | 'JP'): string {
  return country === 'JP' ? '10:00' : '11:00';
}

export function sqlLocalTimestamp(onDate: string, timeHHMM: string, timezone: string) {
  return sql`(${onDate}::date + ${timeHHMM}::time) AT TIME ZONE ${timezone}`;
}
