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

export function addDays(onDate: string, days: number): string {
  return formatYmdUtc(parseYmdUtc(onDate) + days * DAY_MS);
}

export function diffDays(fromDate: string, toDate: string): number {
  return Math.round((parseYmdUtc(toDate) - parseYmdUtc(fromDate)) / DAY_MS);
}

export function firstSaturdayOfMay(year: number): string {
  const may1Ms = Date.UTC(year, 4, 1);
  const may1Dow = new Date(may1Ms).getUTCDay();
  const offsetDays = (6 - may1Dow + 7) % 7;
  return formatYmdUtc(may1Ms + offsetDays * DAY_MS);
}

export function dayBeforeFirstSaturdayOfMay(year: number): string {
  return addDays(firstSaturdayOfMay(year), -1);
}

const FIXED_RACE_DATE_PRIORITY = ['kentucky-derby', 'kentucky-oaks'] as const;

export const FIXED_RACE_DATE_RULES: ReadonlyMap<string, (toYear: number) => string> = new Map([
  ['kentucky-derby', firstSaturdayOfMay],
  ['kentucky-oaks', dayBeforeFirstSaturdayOfMay],
]);

/**
 * Projects a YYYY-MM-DD race date into `toYear` using strict UTC arithmetic.
 * Fixed-calendar races (Kentucky Derby, Kentucky Oaks) use their official
 * calendar rules in deterministic priority order; other races preserve weekday
 * via 364-day steps clamped inside `toYear`, and US races avoid December 25.
 */
export function projectRaceDate(
  onDate: string,
  toYear: number,
  opts?: { country?: 'US' | 'JP'; dayRaceSlugs?: readonly string[] },
): string {
  const ms = parseYmdUtc(onDate);
  const slugSet = new Set(opts?.dayRaceSlugs ?? []);
  for (const slug of FIXED_RACE_DATE_PRIORITY) {
    if (slugSet.has(slug)) {
      return FIXED_RACE_DATE_RULES.get(slug)!(toYear);
    }
  }

  const fromYear = new Date(ms).getUTCFullYear();
  let targetMs = ms + (toYear - fromYear) * 364 * DAY_MS;
  while (new Date(targetMs).getUTCFullYear() < toYear) {
    targetMs += 7 * DAY_MS;
  }
  while (new Date(targetMs).getUTCFullYear() > toYear) {
    targetMs -= 7 * DAY_MS;
  }

  const result = formatYmdUtc(targetMs);
  if ((opts?.country ?? 'JP') === 'US' && result.endsWith('-12-25')) {
    return addDays(result, 1);
  }
  return result;
}
