import type { Country, Grade } from '@/modules/race-days';
import type { DayMinPrice } from './season-queries';

export interface BiggestRaceDayItem {
  raceDaySlug: string;
  onDate: string;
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
    grade: Grade;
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
  grade: Grade;
  obstacle: boolean;
  dateStatus: 'confirmed' | 'tentative';
  startsAt: Date | null;
  distanceM: number;
}

type HeadlineScore = [number, number, number, string];

interface DayBucket {
  meta: BiggestRaceDayItem;
  bestGrade: number;
  timedG1: number;
  confirmedG1: number;
  headlineScore: HeadlineScore;
}

const HEADLINE_PRIORITY: Record<Grade, number> = { G1: 1, G2: 2, G3: 3, L: 4 };

function scoreRow(row: HighlightCandidateRow): HeadlineScore {
  const gRank = HEADLINE_PRIORITY[row.grade];
  const confRank =
    row.dateStatus === 'confirmed' && row.startsAt
      ? 0
      : row.dateStatus === 'confirmed'
        ? 1
        : 2;
  return [gRank, confRank, -row.distanceM, row.raceSlug];
}

function isBetterScore(next: HeadlineScore, prev: HeadlineScore): boolean {
  if (next[0] !== prev[0]) return next[0] < prev[0];
  if (next[1] !== prev[1]) return next[1] < prev[1];
  if (next[2] !== prev[2]) return next[2] < prev[2];
  return next[3].localeCompare(prev[3]) < 0;
}

function toHeadline(row: HighlightCandidateRow): BiggestRaceDayItem['headlineRace'] {
  return {
    slug: row.raceSlug,
    nameEn: row.raceNameEn,
    nameJa: row.raceNameJa,
    grade: row.grade,
    obstacle: row.obstacle,
    dateStatus: row.dateStatus,
  };
}

export function rankBiggestRaceDays(
  rows: readonly HighlightCandidateRow[],
  limit: number,
): BiggestRaceDayItem[] {
  const byDay = new Map<string, DayBucket>();
  for (const row of rows) {
    const gRank = HEADLINE_PRIORITY[row.grade];
    const score = scoreRow(row);
    const existing = byDay.get(row.raceDaySlug);
    if (!existing) {
      byDay.set(row.raceDaySlug, {
        bestGrade: gRank,
        timedG1: row.grade === 'G1' && row.startsAt ? 1 : 0,
        confirmedG1: row.grade === 'G1' && row.dateStatus === 'confirmed' ? 1 : 0,
        headlineScore: score,
        meta: {
          raceDaySlug: row.raceDaySlug,
          onDate: row.onDate,
          venueSlug: row.venueSlug,
          venueNameEn: row.venueNameEn,
          venueNameJa: row.venueNameJa,
          country: row.country,
          region: row.region,
          status: row.status,
          dateStatus: row.dayDateStatus,
          headlineRace: toHeadline(row),
          raceCount: 1,
          g1Count: row.grade === 'G1' ? 1 : 0,
          minPrice: null,
        },
      });
      continue;
    }
    existing.meta.raceCount += 1;
    if (row.grade === 'G1') {
      existing.meta.g1Count += 1;
      if (row.startsAt) existing.timedG1 += 1;
      if (row.dateStatus === 'confirmed') existing.confirmedG1 += 1;
    }
    if (gRank < existing.bestGrade) existing.bestGrade = gRank;
    if (isBetterScore(score, existing.headlineScore)) {
      existing.headlineScore = score;
      existing.meta.headlineRace = toHeadline(row);
    }
  }

  return [...byDay.values()]
    .sort(
      (a, b) =>
        a.bestGrade - b.bestGrade ||
        b.meta.g1Count - a.meta.g1Count ||
        b.timedG1 - a.timedG1 ||
        b.confirmedG1 - a.confirmedG1 ||
        b.meta.raceCount - a.meta.raceCount ||
        a.meta.onDate.localeCompare(b.meta.onDate),
    )
    .slice(0, limit)
    .map((bucket) => bucket.meta);
}
