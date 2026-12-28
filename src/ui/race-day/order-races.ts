import type { Grade, RaceDayDetail } from '@/modules/race-days';

type RaceEntry = RaceDayDetail['races'][number];

const GRADE_ORDER: Record<Grade, number> = { G1: 1, G2: 2, G3: 3, L: 4 };

function gradeRank(grade: Grade | null): number {
  return grade === null ? 5 : GRADE_ORDER[grade];
}

function compareHeadlinePriority(a: RaceEntry, b: RaceEntry): number {
  const gradeDiff = gradeRank(a.grade) - gradeRank(b.grade);
  if (gradeDiff !== 0) return gradeDiff;
  const confRank = (race: RaceEntry) =>
    race.dateStatus === 'confirmed' && race.startsAt !== null
      ? 0
      : race.dateStatus === 'confirmed'
        ? 1
        : 2;
  const rankDiff = confRank(a) - confRank(b);
  if (rankDiff !== 0) return rankDiff;
  if (b.distanceM !== a.distanceM) return b.distanceM - a.distanceM;
  return a.slug.localeCompare(b.slug);
}

export function pickHeadlineRace(races: RaceDayDetail['races']): RaceEntry | undefined {
  if (races.length === 0) return undefined;
  return [...races].sort(compareHeadlinePriority)[0];
}

export function orderRaceDayProgram(races: RaceDayDetail['races']): {
  headline: RaceEntry | undefined;
  supporting: RaceEntry[];
} {
  const headline = pickHeadlineRace(races);
  if (!headline) return { headline: undefined, supporting: [] };

  const supporting = races
    .filter((race) => race.id !== headline.id)
    .sort((a, b) => {
      const aTime = a.startsAt ? a.startsAt.getTime() : null;
      const bTime = b.startsAt ? b.startsAt.getTime() : null;
      if (aTime !== null && bTime !== null && aTime !== bTime) {
        return aTime - bTime;
      }
      if (aTime !== null && bTime === null) return -1;
      if (aTime === null && bTime !== null) return 1;
      const gradeDiff = gradeRank(a.grade) - gradeRank(b.grade);
      if (gradeDiff !== 0) return gradeDiff;
      return a.slug.localeCompare(b.slug);
    });

  return { headline, supporting };
}
