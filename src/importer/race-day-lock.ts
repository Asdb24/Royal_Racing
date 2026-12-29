export type RaceDayStatus = 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled';

export interface RaceDayLockInput {
  onDate: string;
  status: RaceDayStatus;
  oldTimezone: string;
  newTimezone?: string;
  nowIso?: string;
}

export function todayInTz(nowIso: string, tz: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(nowIso));
  const y = parts.find((p) => p.type === 'year')!.value;
  const m = parts.find((p) => p.type === 'month')!.value;
  const d = parts.find((p) => p.type === 'day')!.value;
  return `${y}-${m}-${d}`;
}

export function raceDayLockCutoffDate(oldTimezone: string, nowIso: string): string {
  return todayInTz(nowIso, oldTimezone);
}

/**
 * Determines whether a race day is locked from automatic timestamp/lifecycle
 * mutations during import. Uses `oldTimezone` as the authoritative cutoff so
 * cross-midnight timezone changes lock based on the day's prior local date.
 */
export function isRaceDayLocked({
  onDate,
  status,
  oldTimezone,
  nowIso,
}: RaceDayLockInput): boolean {
  if (status === 'finished') return true;
  if (nowIso !== undefined && onDate < raceDayLockCutoffDate(oldTimezone, nowIso)) {
    return true;
  }
  return false;
}
