import type { MovedRaceDayRef } from './season-move-guard';
import type { ExistingDayInfo, ExistingSeasons } from './season-read';
import type { AdminEditConflict, LoadedSeasonFile } from './types';

export interface RaceDayEditReport {
  /** Days that keep the schedule an admin set. */
  kept: AdminEditConflict[];
  /** Days that lose every race in this run, and the admin's schedule with them. */
  lost: AdminEditConflict[];
}

export interface RaceDayEditInput {
  seasonFiles: readonly LoadedSeasonFile[];
  existing: ExistingSeasons;
  movedRaceDays: readonly MovedRaceDayRef[];
  /** `slug|season` of the races this run removes. */
  retiringRaceKeys: ReadonlySet<string>;
  isOver: (day: ExistingDayInfo) => boolean;
  overwriteAdminEdits: boolean;
}

type Mention = Omit<AdminEditConflict, 'key' | 'table'> & { day: ExistingDayInfo };

/** The edited days this import would touch: named in a file, or left by one of its races. */
function findTouchedEditedDays({ seasonFiles, existing, movedRaceDays, retiringRaceKeys }: RaceDayEditInput): Mention[] {
  const mentions = new Map<number, Mention>();
  const mention = (day: ExistingDayInfo | undefined, file: string, line?: number) => {
    if (day && day.editedByAdminAt !== null && !mentions.has(day.id)) mentions.set(day.id, { day, file, line });
  };
  for (const sf of seasonFiles) {
    for (const { data, line } of sf.rows) mention(existing.dayByKey.get(`${data.venue_slug}|${data.on_date}`), sf.file, line);
  }
  for (const moved of movedRaceDays) mention(existing.dayById.get(moved.raceDayId), moved.file, moved.line);
  for (const race of existing.races) {
    if (!retiringRaceKeys.has(`${race.seriesSlug}|${race.season}`)) continue;
    mention(existing.dayById.get(race.raceDayId), `seasons/${race.season}/${race.sourceGroup}.csv`);
  }
  return [...mentions.values()];
}

function findOccupiedDayIds({ seasonFiles, existing, movedRaceDays, retiringRaceKeys }: RaceDayEditInput): Set<number> {
  const movedAway = new Set(movedRaceDays.map((m) => `${m.raceDayId}|${m.raceSlug}`));
  const occupied = new Set<number>();
  for (const { data } of seasonFiles.flatMap((sf) => sf.rows)) {
    const day = existing.dayByKey.get(`${data.venue_slug}|${data.on_date}`);
    if (day) occupied.add(day.id);
  }
  for (const race of existing.races) {
    const leaves = movedAway.has(`${race.raceDayId}|${race.seriesSlug}`) || retiringRaceKeys.has(`${race.seriesSlug}|${race.season}`);
    if (!leaves) occupied.add(race.raceDayId);
  }
  return occupied;
}

/**
 * What a season import does to the race days whose schedule an admin set by hand.
 * A schedule that goes away with its last race is always reported. Days that are
 * over never change, so they are only worth a word when the admin asked to
 * overwrite such edits.
 */
export function reportRaceDayEdits(input: RaceDayEditInput): RaceDayEditReport {
  const occupied = findOccupiedDayIds(input);
  const report: RaceDayEditReport = { kept: [], lost: [] };
  for (const { day, file, line } of findTouchedEditedDays(input)) {
    const isOver = input.isOver(day);
    const isLost = !isOver && !occupied.has(day.id);
    if (!isLost && isOver !== input.overwriteAdminEdits) continue;
    report[isLost ? 'lost' : 'kept'].push({ file, line, key: day.slug, table: 'race_days' });
  }
  return report;
}
