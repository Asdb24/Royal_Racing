import type { MovedRaceDayRef } from './season-move-guard';
import type { ExistingDayInfo, ExistingSeasons } from './season-read';
import type { AdminEditConflict, LoadedSeasonFile } from './types';

export interface RaceDayEditReport {
  /** Days that keep the schedule an admin set. */
  kept: AdminEditConflict[];
  /** Days that lose every race in this run, and the admin's schedule with them. */
  lost: AdminEditConflict[];
}

/** What a season import does to the race days whose schedule an admin set by hand. */
export function reportRaceDayEdits(
  seasonFiles: readonly LoadedSeasonFile[],
  existing: ExistingSeasons,
  movedRaceDays: readonly MovedRaceDayRef[],
  retiredRaceKeys: ReadonlySet<string> = new Set(),
): RaceDayEditReport {
  const importedSeasons = new Set(seasonFiles.map((sf) => sf.season));
  const movedAway = new Set(movedRaceDays.map((m) => `${m.raceDayId}|${m.raceSlug}`));
  const occupiedDayIds = new Set<number>();
  const mentions = new Map<number, { day: ExistingDayInfo; file: string; line?: number }>();
  const mention = (day: ExistingDayInfo | undefined, file: string, line?: number) => {
    if (day && day.editedByAdminAt !== null && !mentions.has(day.id)) mentions.set(day.id, { day, file, line });
  };

  for (const sf of seasonFiles) {
    for (const { data, line } of sf.rows) {
      const day = existing.dayByKey.get(`${data.venue_slug}|${data.on_date}`);
      if (day) occupiedDayIds.add(day.id);
      mention(day, sf.file, line);
    }
  }
  for (const moved of movedRaceDays) mention(existing.dayById.get(moved.raceDayId), moved.file, moved.line);
  for (const race of existing.races) {
    const leaves = movedAway.has(`${race.raceDayId}|${race.seriesSlug}`) || retiredRaceKeys.has(`${race.seriesSlug}|${race.season}`);
    if (!leaves) occupiedDayIds.add(race.raceDayId);
    if (importedSeasons.has(race.season)) {
      mention(existing.dayById.get(race.raceDayId), `seasons/${race.season}/${race.sourceGroup}.csv`);
    }
  }

  const report: RaceDayEditReport = { kept: [], lost: [] };
  for (const { day, file, line } of mentions.values()) {
    const stays = occupiedDayIds.has(day.id) || day.status === 'cancelled';
    report[stays ? 'kept' : 'lost'].push({ file, line, key: day.slug, table: 'race_days' });
  }
  return report;
}
