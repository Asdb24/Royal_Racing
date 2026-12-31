export type RaceDayStatus = 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled';

export interface RaceDayLockInput {
  onDate: string;
  status: RaceDayStatus;
  oldTimezone: string;
  newTimezone: string;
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

/**
 * First local date that is not locked. A timezone change corrects a wrong
 * value, so around midnight the old and the new zone can disagree about
 * "today". A day counts as past only when both agree: the day under way in the
 * corrected zone stays open, and importing the same files again finds the same
 * answer although the old zone is no longer stored anywhere.
 */
export function raceDayLockCutoffDate(
  oldTimezone: string,
  newTimezone: string,
  nowIso: string,
): string {
  const oldToday = todayInTz(nowIso, oldTimezone);
  const newToday = todayInTz(nowIso, newTimezone);
  return oldToday < newToday ? oldToday : newToday;
}

/** A finished, cancelled, or past race day keeps its times and status during an import. */
export function isRaceDayLocked({
  onDate,
  status,
  oldTimezone,
  newTimezone,
  nowIso,
}: RaceDayLockInput): boolean {
  if (status === 'finished' || status === 'cancelled') return true;
  return nowIso !== undefined && onDate < raceDayLockCutoffDate(oldTimezone, newTimezone, nowIso);
}
