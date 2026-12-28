const DAY_MS = 86_400_000;

function parseYmdUtc(onDate: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(onDate);
  if (!match) {
    throw new Error(`Invalid date format (expected YYYY-MM-DD): ${onDate}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    throw new Error(`Invalid calendar date: ${onDate}`);
  }
  return ms;
}

function formatYmdUtc(ms: number): string {
  const d = new Date(ms);
  const y = String(d.getUTCFullYear()).padStart(4, '0');
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function isoWeekInfo(ms: number): { isoYear: number; isoWeek: number; isoWeekday: number } {
  const d = new Date(ms);
  const isoWeekday = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
  const thursdayMs = ms + (4 - isoWeekday) * DAY_MS;
  const isoYear = new Date(thursdayMs).getUTCFullYear();
  const jan4Ms = Date.UTC(isoYear, 0, 4);
  const jan4Day = new Date(jan4Ms).getUTCDay() === 0 ? 7 : new Date(jan4Ms).getUTCDay();
  const week1MondayMs = jan4Ms - (jan4Day - 1) * DAY_MS;
  const isoWeek =
    Math.floor((ms - (isoWeekday - 1) * DAY_MS - week1MondayMs) / (7 * DAY_MS)) + 1;
  return { isoYear, isoWeek, isoWeekday };
}

function isoWeeksInYear(isoYear: number): number {
  return isoWeekInfo(Date.UTC(isoYear, 11, 28)).isoWeek;
}

/**
 * Returns the YYYY-MM-DD date in `toYear` that has the same ISO-8601 week
 * and ISO weekday as `onDate`. If `onDate` is in ISO week 53 and `toYear`
 * only has 52 ISO weeks, clamps to week 52.
 */
export function sameIsoWeekday(onDate: string, toYear: number): string {
  const ms = parseYmdUtc(onDate);
  const { isoWeek, isoWeekday } = isoWeekInfo(ms);
  const targetWeek = Math.min(isoWeek, isoWeeksInYear(toYear));
  const jan4Ms = Date.UTC(toYear, 0, 4);
  const jan4Day = new Date(jan4Ms).getUTCDay() === 0 ? 7 : new Date(jan4Ms).getUTCDay();
  const week1MondayMs = jan4Ms - (jan4Day - 1) * DAY_MS;
  const targetMs =
    week1MondayMs + (targetWeek - 1) * 7 * DAY_MS + (isoWeekday - 1) * DAY_MS;
  return formatYmdUtc(targetMs);
}
