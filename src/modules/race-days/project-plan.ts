import {
  addDays,
  diffDays,
  evaluateFixedDateRule,
  FIXED_DATE_RULES,
  isFixedDateRule,
  projectRaceDate,
  type DateRule,
} from './project-date';

export interface PlanSourceRace {
  venueId: number;
  country: 'US' | 'JP';
  onDate: string;
  seriesSlug: string;
  dateRule?: DateRule | null;
  anchorSlug?: string | null;
}

interface SourceDay {
  key: string;
  venueId: number;
  country: 'US' | 'JP';
  srcDate: string;
  rules: Set<DateRule>;
}

interface AnchorAssignment {
  venueId: number;
  srcDate: string;
  targetDate: string;
  shift: number;
  priority: number;
}

function isInYear(dateStr: string, year: number): boolean {
  return dateStr.startsWith(`${String(year).padStart(4, '0')}-`);
}

function clampToYear(dateStr: string, toYear: number): string {
  let out = dateStr;
  while (Number(out.slice(0, 4)) < toYear) out = addDays(out, 7);
  while (Number(out.slice(0, 4)) > toYear) out = addDays(out, -7);
  return out;
}

function isForbidden(dateStr: string, country: 'US' | 'JP', occupied: ReadonlySet<string>): boolean {
  return occupied.has(dateStr) || (country === 'US' && dateStr.endsWith('-12-25'));
}

function findFreeTargetDate(
  initial: string,
  toYear: number,
  country: 'US' | 'JP',
  occupied: ReadonlySet<string>,
): string {
  const start = clampToYear(initial, toYear);
  if (!isForbidden(start, country, occupied)) return start;
  for (const step of [7, -7, 1, -1]) {
    for (let cand = addDays(start, step); isInYear(cand, toYear); cand = addDays(cand, step)) {
      if (!isForbidden(cand, country, occupied)) return cand;
    }
  }
  throw new Error(`No free projection date found in ${toYear} near ${initial}`);
}

function groupSourceDays(sourceRaces: readonly PlanSourceRace[]): SourceDay[] {
  const map = new Map<string, SourceDay>();
  for (const r of sourceRaces) {
    const key = `${r.venueId}|${r.onDate}`;
    const existing = map.get(key) ?? {
      key,
      venueId: r.venueId,
      country: r.country,
      srcDate: r.onDate,
      rules: new Set<DateRule>(),
    };
    if (r.dateRule) existing.rules.add(r.dateRule);
    map.set(key, existing);
  }
  return [...map.values()].sort(
    (a, b) => a.venueId - b.venueId || a.srcDate.localeCompare(b.srcDate),
  );
}

function assertNoAnchorCycles(sourceRaces: readonly PlanSourceRace[]): void {
  const anchorBySlug = new Map<string, string>();
  for (const r of sourceRaces) {
    if (r.dateRule === 'offset-from-anchor' && r.anchorSlug) {
      if (r.anchorSlug === r.seriesSlug) {
        throw new Error(`Circular date anchor detected: ${r.seriesSlug} -> ${r.anchorSlug}`);
      }
      anchorBySlug.set(r.seriesSlug, r.anchorSlug);
    }
  }
  const state = new Map<string, 'visiting' | 'done'>();
  const stack: string[] = [];
  function visit(slug: string): void {
    const st = state.get(slug);
    if (st === 'done') return;
    if (st === 'visiting') {
      const idx = stack.indexOf(slug);
      throw new Error(`Circular date anchor detected: ${[...stack.slice(idx), slug].join(' -> ')}`);
    }
    state.set(slug, 'visiting');
    stack.push(slug);
    const next = anchorBySlug.get(slug);
    if (next) visit(next);
    stack.pop();
    state.set(slug, 'done');
  }
  for (const slug of [...anchorBySlug.keys()].sort()) visit(slug);
}

function resolveRuleAnchors(
  days: readonly SourceDay[],
  sourceRaces: readonly PlanSourceRace[],
  toYear: number,
): Map<string, AnchorAssignment> {
  assertNoAnchorCycles(sourceRaces);
  const anchors = new Map<string, AnchorAssignment>();
  const dayBySlug = new Map<string, SourceDay>();
  const dayByKey = new Map(days.map((d) => [d.key, d]));

  for (const r of sourceRaces) {
    const day = dayByKey.get(`${r.venueId}|${r.onDate}`);
    if (day && !dayBySlug.has(r.seriesSlug)) {
      dayBySlug.set(r.seriesSlug, day);
    }
  }

  for (const day of days) {
    const fixedIdx = FIXED_DATE_RULES.findIndex((rule) => day.rules.has(rule));
    if (fixedIdx >= 0) {
      const rule = FIXED_DATE_RULES[fixedIdx]!;
      if (!isFixedDateRule(rule)) continue;
      const targetDate = evaluateFixedDateRule(rule, toYear);
      anchors.set(day.key, {
        venueId: day.venueId,
        srcDate: day.srcDate,
        targetDate,
        shift: diffDays(day.srcDate, targetDate),
        priority: fixedIdx,
      });
    }
  }

  const offsetRaces = [...sourceRaces]
    .filter((r) => r.dateRule === 'offset-from-anchor' && r.anchorSlug)
    .sort((a, b) => a.onDate.localeCompare(b.onDate) || a.seriesSlug.localeCompare(b.seriesSlug));

  let depth = 0;
  let progressed = true;
  while (progressed) {
    progressed = false;
    depth += 1;
    for (const r of offsetRaces) {
      const day = dayByKey.get(`${r.venueId}|${r.onDate}`);
      const anchorDay = dayBySlug.get(r.anchorSlug!);
      if (!day || !anchorDay || anchors.has(day.key)) continue;
      const anchor = anchors.get(anchorDay.key);
      if (!anchor) continue;
      const targetDate = clampToYear(addDays(anchor.targetDate, diffDays(anchor.srcDate, day.srcDate)), toYear);
      anchors.set(day.key, {
        venueId: day.venueId,
        srcDate: day.srcDate,
        targetDate,
        shift: diffDays(day.srcDate, targetDate),
        priority: FIXED_DATE_RULES.length + depth,
      });
      progressed = true;
    }
  }
  return anchors;
}

function findBestNeighborAnchor(
  day: SourceDay,
  anchorList: readonly AnchorAssignment[],
): AnchorAssignment | null {
  let best: AnchorAssignment | null = null;
  let bestDist = Infinity;
  for (const anchor of anchorList) {
    if (anchor.venueId !== day.venueId) continue;
    const dist = Math.abs(diffDays(anchor.srcDate, day.srcDate));
    if (dist > 3) continue;
    if (
      best === null ||
      dist < bestDist ||
      (dist === bestDist && anchor.priority < best.priority) ||
      (dist === bestDist && anchor.priority === best.priority && anchor.srcDate < best.srcDate)
    ) {
      best = anchor;
      bestDist = dist;
    }
  }
  return best;
}

/**
 * Computes deterministic, collision-free target dates for every source
 * `(venueId, onDate)` day in a season, independent of input row order.
 * - Fixed and offset anchor rules come from `race_series` metadata.
 * - Same-venue US days within ±3 days of an anchor shift by the anchor's delta.
 * - Two distinct source days at the same venue never merge onto one target date.
 * - No US date lands on December 25.
 */
export function planSeasonTargetDates(
  sourceRaces: readonly PlanSourceRace[],
  toYear: number,
): Map<string, string> {
  const days = groupSourceDays(sourceRaces);
  const anchors = resolveRuleAnchors(days, sourceRaces, toYear);
  const anchorList = [...anchors.values()].sort(
    (a, b) => a.priority - b.priority || a.srcDate.localeCompare(b.srcDate),
  );

  const neighbors: Array<{ day: SourceDay; initial: string }> = [];
  const regular: Array<{ day: SourceDay; initial: string }> = [];
  for (const day of days) {
    if (anchors.has(day.key)) continue;
    const bestAnchor = day.country === 'US' ? findBestNeighborAnchor(day, anchorList) : null;
    if (bestAnchor) {
      neighbors.push({ day, initial: clampToYear(addDays(day.srcDate, bestAnchor.shift), toYear) });
    } else {
      regular.push({
        day,
        initial: projectRaceDate(day.srcDate, toYear, {
          country: day.country,
          dayDateRules: [...day.rules],
        }),
      });
    }
  }

  const occupiedByVenue = new Map<number, Set<string>>();
  const claim = (day: SourceDay, initial: string): string => {
    const occupied = occupiedByVenue.get(day.venueId) ?? new Set<string>();
    const chosen = findFreeTargetDate(initial, toYear, day.country, occupied);
    occupied.add(chosen);
    occupiedByVenue.set(day.venueId, occupied);
    return chosen;
  };

  const result = new Map<string, string>();
  for (const day of days) {
    const anchor = anchors.get(day.key);
    if (anchor) result.set(day.key, claim(day, anchor.targetDate));
  }
  for (const { day, initial } of neighbors) result.set(day.key, claim(day, initial));
  for (const { day, initial } of regular) result.set(day.key, claim(day, initial));
  return result;
}
