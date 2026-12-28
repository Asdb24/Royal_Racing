import {
  addDays,
  dayBeforeFirstSaturdayOfMay,
  diffDays,
  firstSaturdayOfMay,
  projectRaceDate,
} from './project-date';

export interface PlanSourceRace {
  venueId: number;
  country: 'US' | 'JP';
  onDate: string;
  seriesSlug: string;
}

interface SourceDay {
  key: string;
  venueId: number;
  country: 'US' | 'JP';
  srcDate: string;
  slugs: Set<string>;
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
  while (Number(out.slice(0, 4)) < toYear) {
    out = addDays(out, 7);
  }
  while (Number(out.slice(0, 4)) > toYear) {
    out = addDays(out, -7);
  }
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
  if (!isForbidden(start, country, occupied)) {
    return start;
  }
  for (let cand = addDays(start, 7); isInYear(cand, toYear); cand = addDays(cand, 7)) {
    if (!isForbidden(cand, country, occupied)) return cand;
  }
  for (let cand = addDays(start, -7); isInYear(cand, toYear); cand = addDays(cand, -7)) {
    if (!isForbidden(cand, country, occupied)) return cand;
  }
  for (let cand = addDays(start, 1); isInYear(cand, toYear); cand = addDays(cand, 1)) {
    if (!isForbidden(cand, country, occupied)) return cand;
  }
  for (let cand = addDays(start, -1); isInYear(cand, toYear); cand = addDays(cand, -1)) {
    if (!isForbidden(cand, country, occupied)) return cand;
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
      slugs: new Set<string>(),
    };
    existing.slugs.add(r.seriesSlug);
    map.set(key, existing);
  }
  return [...map.values()].sort(
    (a, b) => a.venueId - b.venueId || a.srcDate.localeCompare(b.srcDate),
  );
}

function pickUsAnchors(days: readonly SourceDay[], toYear: number): Map<string, AnchorAssignment> {
  const anchors = new Map<string, AnchorAssignment>();
  const usDays = days.filter((d) => d.country === 'US');
  const derbyDay = usDays.find((d) => d.slugs.has('kentucky-derby'));
  const oaksDay = usDays.find((d) => d.slugs.has('kentucky-oaks'));
  const preaknessDay = usDays.find((d) => d.slugs.has('preakness-stakes'));
  const belmontDay = usDays.find((d) => d.slugs.has('belmont-stakes'));

  if (derbyDay) {
    const targetDate = firstSaturdayOfMay(toYear);
    anchors.set(derbyDay.key, {
      venueId: derbyDay.venueId,
      srcDate: derbyDay.srcDate,
      targetDate,
      shift: diffDays(derbyDay.srcDate, targetDate),
      priority: 0,
    });
  }
  if (oaksDay && !anchors.has(oaksDay.key)) {
    const targetDate = dayBeforeFirstSaturdayOfMay(toYear);
    anchors.set(oaksDay.key, {
      venueId: oaksDay.venueId,
      srcDate: oaksDay.srcDate,
      targetDate,
      shift: diffDays(oaksDay.srcDate, targetDate),
      priority: 1,
    });
  }
  if (derbyDay && preaknessDay && !anchors.has(preaknessDay.key)) {
    const derbyTarget = anchors.get(derbyDay.key)!.targetDate;
    const rawTarget = addDays(derbyTarget, diffDays(derbyDay.srcDate, preaknessDay.srcDate));
    const targetDate = clampToYear(rawTarget, toYear);
    anchors.set(preaknessDay.key, {
      venueId: preaknessDay.venueId,
      srcDate: preaknessDay.srcDate,
      targetDate,
      shift: diffDays(preaknessDay.srcDate, targetDate),
      priority: 2,
    });
  }
  if (derbyDay && belmontDay && !anchors.has(belmontDay.key)) {
    const derbyTarget = anchors.get(derbyDay.key)!.targetDate;
    const rawTarget = addDays(derbyTarget, diffDays(derbyDay.srcDate, belmontDay.srcDate));
    const targetDate = clampToYear(rawTarget, toYear);
    anchors.set(belmontDay.key, {
      venueId: belmontDay.venueId,
      srcDate: belmontDay.srcDate,
      targetDate,
      shift: diffDays(belmontDay.srcDate, targetDate),
      priority: 3,
    });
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
      (dist === bestDist &&
        anchor.priority === best.priority &&
        anchor.srcDate < best.srcDate)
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
 * - US Triple Crown anchors preserve spacing relative to Kentucky Derby.
 * - Same-venue US days within ±3 days of an anchor shift by the anchor's delta.
 * - Two distinct source days at the same venue never merge onto one target date.
 * - No US date lands on December 25.
 */
export function planSeasonTargetDates(
  sourceRaces: readonly PlanSourceRace[],
  toYear: number,
): Map<string, string> {
  const days = groupSourceDays(sourceRaces);
  const anchors = pickUsAnchors(days, toYear);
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
      regular.push({ day, initial: projectRaceDate(day.srcDate, toYear, { country: day.country }) });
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
  for (const { day, initial } of neighbors) {
    result.set(day.key, claim(day, initial));
  }
  for (const { day, initial } of regular) {
    result.set(day.key, claim(day, initial));
  }
  return result;
}
