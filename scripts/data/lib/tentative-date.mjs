// Shared tentative 2027 date projection for US and Japan racing schedules.
// Rule: add (targetYear - baseYear) * 364 days (2026 -> +364, 2025 -> +728, 2024 -> +1092),
// then apply US holidays / Christmas shift / official meet calendar snapping.

const DAY_MS = 86_400_000;

export const US_HOLIDAYS_2026 = Object.freeze({
  memorial_day: '2026-05-25',
  independence_day: '2026-07-04',
  labor_day: '2026-09-07',
  thanksgiving: '2026-11-26',
});

export const US_HOLIDAYS_2027 = Object.freeze({
  memorial_day: '2027-05-31',
  independence_day: '2027-07-04',
  labor_day: '2027-09-06',
  thanksgiving: '2027-11-25',
});

const US_2026_HOLIDAY_TO_2027 = new Map([
  [US_HOLIDAYS_2026.memorial_day, US_HOLIDAYS_2027.memorial_day],
  [US_HOLIDAYS_2026.independence_day, US_HOLIDAYS_2027.independence_day],
  [US_HOLIDAYS_2026.labor_day, US_HOLIDAYS_2027.labor_day],
  [US_HOLIDAYS_2026.thanksgiving, US_HOLIDAYS_2027.thanksgiving],
]);

function parseYmdUtc(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr));
  if (!m) {
    throw new Error(`Invalid date format (expected YYYY-MM-DD): ${dateStr}`);
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const ms = Date.UTC(year, month - 1, day);
  const dt = new Date(ms);
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() + 1 !== month ||
    dt.getUTCDate() !== day
  ) {
    throw new Error(`Invalid calendar date: ${dateStr}`);
  }
  return { year, month, day, ms, weekday: dt.getUTCDay() };
}

function formatYmdUtc(ms) {
  const dt = new Date(ms);
  const y = String(dt.getUTCFullYear()).padStart(4, '0');
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(dateStr, days) {
  const { ms } = parseYmdUtc(dateStr);
  return formatYmdUtc(ms + days * DAY_MS);
}

export function diffDays(fromDate, toDate) {
  const a = parseYmdUtc(fromDate);
  const b = parseYmdUtc(toDate);
  return Math.round((b.ms - a.ms) / DAY_MS);
}

export function weekdayUtc(dateStr) {
  return parseYmdUtc(dateStr).weekday; // 0=Sun .. 6=Sat
}

function isInsideMeetWindows(dateStr, meetWindows) {
  const dow = weekdayUtc(dateStr);
  for (const w of meetWindows) {
    if (dateStr >= w.start && dateStr <= w.end) {
      if (!Array.isArray(w.weekdays) || w.weekdays.length === 0 || w.weekdays.includes(dow)) {
        return true;
      }
    }
  }
  return false;
}

function snapToMeetWindowsSameWeekday(dateStr, meetWindows) {
  if (isInsideMeetWindows(dateStr, meetWindows)) return dateStr;
  const targetDow = weekdayUtc(dateStr);
  let best = null;
  let bestDist = Infinity;
  let bestAny = null;
  let bestAnyDist = Infinity;

  for (const w of meetWindows) {
    const startMs = parseYmdUtc(w.start).ms;
    const endMs = parseYmdUtc(w.end).ms;
    const allowed = Array.isArray(w.weekdays) && w.weekdays.length > 0 ? w.weekdays : null;

    for (let ms = startMs; ms <= endMs; ms += DAY_MS) {
      const dow = new Date(ms).getUTCDay();
      if (allowed && !allowed.includes(dow)) continue;
      const candidate = formatYmdUtc(ms);
      const dist = Math.abs(diffDays(dateStr, candidate));
      if (dist < bestAnyDist || (dist === bestAnyDist && candidate < bestAny)) {
        bestAny = candidate;
        bestAnyDist = dist;
      }
      if (dow !== targetDow) continue;
      if (dist < bestDist || (dist === bestDist && candidate < best)) {
        best = candidate;
        bestDist = dist;
      }
    }
  }

  return best ?? bestAny ?? dateStr;
}

function snapToNearestVenueDate(dateStr, venueDates) {
  const dateSet = venueDates instanceof Set ? venueDates : new Set(venueDates);
  if (dateSet.has(dateStr)) return dateStr;
  let best = null;
  let bestDist = Infinity;
  for (const candidate of dateSet) {
    const dist = Math.abs(diffDays(dateStr, candidate));
    if (dist < bestDist || (dist === bestDist && candidate < best)) {
      best = candidate;
      bestDist = dist;
    }
  }
  return best ?? dateStr;
}

/**
 * Project a historical base date into targetYear (default 2027) using +364 * (targetYear - baseYear).
 *
 * Options:
 * - targetYear: number (default 2027)
 * - country: 'US' | 'JP' (default 'US')
 * - holiday: false | 'memorial_day' | 'independence_day' | 'labor_day' | 'thanksgiving'
 *            When omitted (undefined), auto-maps exact 2026 US holidays.
 * - holidayOffset: integer days added after mapping explicit holiday (default 0)
 * - meetWindows: array of { start, end, weekdays?: number[] (0=Sun..6=Sat) } for US tracks
 * - venueDates: array/Set of YYYY-MM-DD meeting dates for JP JRA tracks
 */
export function projectTentativeDate(baseDate, opts = {}) {
  const targetYear = opts.targetYear ?? 2027;
  const country = opts.country ?? 'US';
  const holiday = opts.holiday;
  const holidayOffset = opts.holidayOffset ?? 0;

  const parsed = parseYmdUtc(baseDate);
  if (parsed.year >= targetYear) {
    throw new Error(`Base date ${baseDate} must be before target year ${targetYear}`);
  }

  let out;
  if (country === 'US' && typeof holiday === 'string') {
    const holidayDate = US_HOLIDAYS_2027[holiday];
    if (!holidayDate) throw new Error(`Unknown US holiday key: ${holiday}`);
    out = addDays(holidayDate, holidayOffset);
  } else if (country === 'US' && holiday !== false && targetYear === 2027 && US_2026_HOLIDAY_TO_2027.has(baseDate)) {
    out = US_2026_HOLIDAY_TO_2027.get(baseDate);
  } else {
    const deltaDays = (targetYear - parsed.year) * 364;
    out = addDays(baseDate, deltaDays);
  }

  if (country === 'US' && out === `${targetYear}-12-25`) {
    out = `${targetYear}-12-26`;
  }

  if (country === 'US' && Array.isArray(opts.meetWindows) && opts.meetWindows.length > 0) {
    out = snapToMeetWindowsSameWeekday(out, opts.meetWindows);
    if (out === `${targetYear}-12-25`) {
      out = `${targetYear}-12-26`;
    }
  }

  if (country === 'JP' && opts.venueDates) {
    out = snapToNearestVenueDate(out, opts.venueDates);
  }

  return out;
}
