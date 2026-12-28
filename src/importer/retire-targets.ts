import type { PlannedImport } from './orchestrate-write';

export interface RetireItem {
  file: string;
  key: string;
  id: number;
}

export interface RetireRaceItem extends RetireItem {
  raceDayId: number;
  seriesId: number;
}

export interface RetireHorseJockeyItem {
  file: string;
  key: string;
  horseSlug: string;
  jockeySlug: string;
}

export interface RetireTargets {
  horseJockeys: RetireHorseJockeyItem[];
  horseTitles: RetireItem[];
  venueEvents: RetireItem[];
  races: RetireRaceItem[];
  jockeys: RetireItem[];
  horses: RetireItem[];
  venues: RetireItem[];
}

function collectHorseJockeyTargets(planned: PlannedImport): RetireHorseJockeyItem[] {
  const missing = planned.horseJockeyPlan?.missing ?? [];
  return missing.map((key) => {
    const sep = key.indexOf('|');
    return {
      file: 'horse-jockeys.csv',
      key,
      horseSlug: key.slice(0, sep),
      jockeySlug: key.slice(sep + 1),
    };
  });
}

function collectHorseTitleTargets(planned: PlannedImport): RetireItem[] {
  const missing = planned.horseTitlePlan?.missing ?? [];
  const existing = planned.existingHorseTitles;
  if (!existing) return [];
  const items: RetireItem[] = [];
  for (const key of missing) {
    const cur = existing.get(key);
    if (cur) items.push({ file: 'horse-titles.csv', key, id: cur.id });
  }
  return items;
}

function collectVenueEventTargets(planned: PlannedImport): RetireItem[] {
  if (!planned.venueEventPlan || !planned.existingVenueEvents) return [];
  const items: RetireItem[] = [];
  for (const fp of planned.venueEventPlan.filePlans) {
    for (const key of fp.report.missing) {
      const cur = planned.existingVenueEvents.byKey.get(key);
      if (cur) items.push({ file: fp.report.file, key, id: cur.id });
    }
  }
  return items;
}

function collectRaceTargets(planned: PlannedImport): RetireRaceItem[] {
  if (!planned.seasonPlan || !planned.existingSeasons) return [];
  const items: RetireRaceItem[] = [];
  for (const fp of planned.seasonPlan.filePlans) {
    for (const slug of fp.report.missing) {
      const cur = planned.existingSeasons.raceByKey.get(`${slug}|${fp.season}`);
      if (cur) {
        items.push({
          file: fp.report.file,
          key: slug,
          id: cur.id,
          raceDayId: cur.raceDayId,
          seriesId: cur.seriesId,
        });
      }
    }
  }
  return items;
}

function collectSimpleTargets(
  file: string,
  missing: readonly string[],
  bySlug: ReadonlyMap<string, { id: number }> | undefined,
): RetireItem[] {
  if (!bySlug) return [];
  const items: RetireItem[] = [];
  for (const slug of missing) {
    const cur = bySlug.get(slug);
    if (cur) items.push({ file, key: slug, id: cur.id });
  }
  return items;
}

export function buildRetireTargets(planned: PlannedImport): RetireTargets {
  return {
    horseJockeys: collectHorseJockeyTargets(planned),
    horseTitles: collectHorseTitleTargets(planned),
    venueEvents: collectVenueEventTargets(planned),
    races: collectRaceTargets(planned),
    jockeys: collectSimpleTargets('jockeys.csv', planned.jockeyPlan?.missing ?? [], planned.existingJockeys?.bySlug),
    horses: collectSimpleTargets('horses.csv', planned.horsePlan?.missing ?? [], planned.existingHorses?.bySlug),
    venues: collectSimpleTargets('venues.csv', planned.venuePlan?.missing ?? [], planned.existingVenues?.bySlug),
  };
}
