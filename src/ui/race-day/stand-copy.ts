import type { RaceDayDetail } from '@/modules/race-days';
import type { StandCode } from '@/ui/course';
import { pickHeadlineRace } from './order-races';

export function resolveRaceDayDiscipline(
  day: Pick<RaceDayDetail, 'venue' | 'races'>,
): RaceDayDetail['venue']['discipline'] {
  if (day.venue.discipline === 'banei') {
    return 'banei';
  }
  if (day.venue.discipline !== 'gallop') {
    return day.venue.discipline;
  }
  const headline = pickHeadlineRace(day.races);
  if (headline && headline.discipline !== 'gallop') {
    return headline.discipline;
  }
  return day.venue.discipline;
}

export function resolveStandLabel(
  code: StandCode,
  discipline: RaceDayDetail['venue']['discipline'],
  defaultLabel: string,
  tRaceDay: (key: string) => string,
): string {
  if (discipline === 'banei') {
    return tRaceDay(`baneiStands.${code}`);
  }
  return defaultLabel;
}

export function resolveStandViewText(
  trackView: string,
  discipline: RaceDayDetail['venue']['discipline'],
  tRaceDay: (key: string) => string,
): string {
  const key = trackView.trim().toLowerCase();
  if (key === 'bend' || key === 'main' || key === 'finish' || key === 'rail') {
    if (discipline === 'banei') return tRaceDay(`baneiViews.${key}`);
    if (discipline === 'harness') return tRaceDay(`harnessViews.${key}`);
    return tRaceDay(`viewDescriptions.${key}`);
  }
  return trackView;
}
