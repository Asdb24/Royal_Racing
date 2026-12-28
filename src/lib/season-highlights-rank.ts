import type { Country, Grade } from '@/modules/race-days';
import type { DayMinPrice } from './season-queries';

export interface BiggestRaceDayItem {
  raceDaySlug: string;
  onDate: string;
  endDate: string | null;
  headlineDate: string;
  daySlugs: string[];
  venueSlug: string;
  venueNameEn: string;
  venueNameJa: string | null;
  country: Country;
  region: string;
  status: 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled';
  dateStatus: 'confirmed' | 'tentative';
  headlineRace: {
    slug: string;
    nameEn: string;
    nameJa: string | null;
    grade: Grade | null;
    localGrade: string | null;
    obstacle: boolean;
    dateStatus: 'confirmed' | 'tentative';
  };
  raceCount: number;
  g1Count: number;
  minPrice: DayMinPrice | null;
}

export interface HighlightCandidateRow {
  raceDaySlug: string;
  onDate: string;
  venueSlug: string;
  venueNameEn: string;
  venueNameJa: string | null;
  country: Country;
  region: string;
  status: 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled';
  dayDateStatus: 'confirmed' | 'tentative';
  raceSlug: string;
  raceNameEn: string;
  raceNameJa: string | null;
  grade: Grade | null;
  localGrade: string | null;
  obstacle: boolean;
  dateStatus: 'confirmed' | 'tentative';
  startsAt: Date | null;
  distanceM: number;
}

type HeadlineScore = [number, number, number, number, string];
type PeakRank = [number, number, number, number, number];

interface DayBucket {
  meta: BiggestRaceDayItem;
  bestGrade: number;
  timedG1: number;
  confirmedG1: number;
  headlineScore: HeadlineScore;
  peakRank: PeakRank;
}

const HEADLINE_PRIORITY: Record<Grade, number> = { G1: 1, G2: 2, G3: 3, L: 4 };
const UNGRADED_PRIORITY = 5;
const MIN_PER_COUNTRY = 2;

function diffYmdDays(fromDate: string, toDate: string): number {
  const from = Date.UTC(Number(fromDate.slice(0, 4)), Number(fromDate.slice(5, 7)) - 1, Number(fromDate.slice(8, 10)));
  const to = Date.UTC(Number(toDate.slice(0, 4)), Number(toDate.slice(5, 7)) - 1, Number(toDate.slice(8, 10)));
  return Math.round((to - from) / 86_400_000);
}

function gradePriority(grade: Grade | null): number {
  return grade === null ? UNGRADED_PRIORITY : HEADLINE_PRIORITY[grade];
}

function scoreRow(row: HighlightCandidateRow): HeadlineScore {
  const confRank = row.dateStatus === 'confirmed' && row.startsAt ? 0 : row.dateStatus === 'confirmed' ? 1 : 2;
  return [gradePriority(row.grade), row.obstacle ? 1 : 0, confRank, -row.distanceM, row.raceSlug];
}

function isBetterTuple(next: readonly number[], prev: readonly number[]): boolean {
  for (let i = 0; i < next.length; i++) {
    if (next[i]! !== prev[i]!) return next[i]! < prev[i]!;
  }
  return false;
}

function isBetterScore(next: HeadlineScore, prev: HeadlineScore): boolean {
  for (let i = 0; i < 4; i++) {
    if (next[i]! !== prev[i]!) return next[i]! < prev[i]!;
  }
  return next[4].localeCompare(prev[4]) < 0;
}

function toHeadline(row: HighlightCandidateRow): BiggestRaceDayItem['headlineRace'] {
  return {
    slug: row.raceSlug,
    nameEn: row.raceNameEn,
    nameJa: row.raceNameJa,
    grade: row.grade,
    localGrade: row.localGrade,
    obstacle: row.obstacle,
    dateStatus: row.dateStatus,
  };
}

function compareBucketsByRank(a: DayBucket, b: DayBucket): number {
  return (
    a.bestGrade - b.bestGrade ||
    b.meta.g1Count - a.meta.g1Count ||
    b.timedG1 - a.timedG1 ||
    b.confirmedG1 - a.confirmedG1 ||
    b.meta.raceCount - a.meta.raceCount ||
    a.meta.onDate.localeCompare(b.meta.onDate) ||
    a.meta.raceDaySlug.localeCompare(b.meta.raceDaySlug)
  );
}

function bucketDayRows(rows: readonly HighlightCandidateRow[]): DayBucket[] {
  const byDay = new Map<string, DayBucket>();
  for (const row of rows) {
    const gRank = gradePriority(row.grade);
    const score = scoreRow(row);
    const g1 = row.grade === 'G1' ? 1 : 0;
    const timed = g1 && row.startsAt ? 1 : 0;
    const conf = g1 && row.dateStatus === 'confirmed' ? 1 : 0;
    const existing = byDay.get(row.raceDaySlug);
    if (!existing) {
      byDay.set(row.raceDaySlug, {
        bestGrade: gRank, timedG1: timed, confirmedG1: conf, headlineScore: score, peakRank: [gRank, -g1, -timed, -conf, -1],
        meta: {
          raceDaySlug: row.raceDaySlug, onDate: row.onDate, endDate: null, headlineDate: row.onDate, daySlugs: [row.raceDaySlug],
          venueSlug: row.venueSlug, venueNameEn: row.venueNameEn, venueNameJa: row.venueNameJa, country: row.country,
          region: row.region, status: row.status, dateStatus: row.dayDateStatus, headlineRace: toHeadline(row),
          raceCount: 1, g1Count: g1, minPrice: null,
        },
      });
      continue;
    }
    existing.meta.raceCount += 1;
    existing.meta.g1Count += g1;
    existing.timedG1 += timed;
    existing.confirmedG1 += conf;
    if (gRank < existing.bestGrade) existing.bestGrade = gRank;
    if (isBetterScore(score, existing.headlineScore)) {
      existing.headlineScore = score;
      existing.meta.headlineRace = toHeadline(row);
    }
    existing.peakRank = [existing.bestGrade, -existing.meta.g1Count, -existing.timedG1, -existing.confirmedG1, -existing.meta.raceCount];
  }
  return [...byDay.values()];
}

function mergeConsecutiveVenueDays(buckets: readonly DayBucket[]): DayBucket[] {
  const byVenue = new Map<string, DayBucket[]>();
  for (const bucket of buckets) {
    const list = byVenue.get(bucket.meta.venueSlug) ?? [];
    list.push(bucket);
    byVenue.set(bucket.meta.venueSlug, list);
  }
  const merged: DayBucket[] = [];
  for (const venueBuckets of byVenue.values()) {
    venueBuckets.sort((a, b) => a.meta.onDate.localeCompare(b.meta.onDate));
    for (const next of venueBuckets) {
      const prev = merged.length > 0 && merged[merged.length - 1]!.meta.venueSlug === next.meta.venueSlug ? merged[merged.length - 1]! : null;
      const prevEnd = prev ? (prev.meta.endDate ?? prev.meta.onDate) : null;
      if (!prev || !prevEnd || prev.bestGrade >= UNGRADED_PRIORITY || prev.bestGrade !== next.bestGrade || diffYmdDays(prevEnd, next.meta.onDate) !== 1) {
        merged.push(next);
        continue;
      }
      prev.meta.endDate = next.meta.onDate;
      prev.meta.daySlugs = [...prev.meta.daySlugs, ...next.meta.daySlugs];
      prev.meta.raceCount += next.meta.raceCount;
      prev.meta.g1Count += next.meta.g1Count;
      prev.timedG1 += next.timedG1;
      prev.confirmedG1 += next.confirmedG1;
      if (isBetterTuple(next.peakRank, prev.peakRank)) {
        prev.peakRank = next.peakRank;
      }
      if (isBetterScore(next.headlineScore, prev.headlineScore)) {
        prev.headlineScore = next.headlineScore;
        prev.meta.headlineRace = next.meta.headlineRace;
        prev.meta.headlineDate = next.meta.headlineDate;
        prev.meta.raceDaySlug = next.meta.raceDaySlug;
        prev.meta.status = next.meta.status;
        prev.meta.dateStatus = next.meta.dateStatus;
      }
    }
  }
  return merged;
}

function selectWithCountryBalance(pool: readonly DayBucket[], remaining: number): DayBucket[] {
  if (remaining <= 0 || pool.length === 0) return [];
  const sorted = [...pool].sort(compareBucketsByRank);
  const selected: DayBucket[] = [];
  const picked = new Set<string>();
  const countries = [...new Set(sorted.map((b) => b.meta.country))].sort();
  if (countries.length > 1) {
    const quota = Math.min(MIN_PER_COUNTRY, Math.floor(remaining / countries.length));
    for (const country of countries) {
      for (let slot = 0; slot < quota && selected.length < remaining; slot++) {
        const candidate = sorted.filter((b) => b.meta.country === country)[slot];
        if (candidate && !picked.has(candidate.meta.raceDaySlug)) {
          picked.add(candidate.meta.raceDaySlug);
          selected.push(candidate);
        }
      }
    }
  }
  for (const bucket of sorted) {
    if (selected.length >= remaining) break;
    if (!picked.has(bucket.meta.raceDaySlug)) {
      picked.add(bucket.meta.raceDaySlug);
      selected.push(bucket);
    }
  }
  return selected;
}

export function rankBiggestRaceDays(rows: readonly HighlightCandidateRow[], limit: number): BiggestRaceDayItem[] {
  const merged = mergeConsecutiveVenueDays(bucketDayRows(rows));
  const graded = merged.filter((b) => b.bestGrade < UNGRADED_PRIORITY);
  const ungraded = merged.filter((b) => b.bestGrade === UNGRADED_PRIORITY);
  const selected = selectWithCountryBalance(graded, limit);
  if (selected.length < limit) selected.push(...selectWithCountryBalance(ungraded, limit - selected.length));
  return selected
    .map((b) => b.meta)
    .sort((a, b) => a.onDate.localeCompare(b.onDate) || (a.endDate ?? a.onDate).localeCompare(b.endDate ?? b.onDate) || a.raceDaySlug.localeCompare(b.raceDaySlug));
}
