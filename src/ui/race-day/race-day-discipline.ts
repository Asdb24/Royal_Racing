import type { RaceDayDetail } from '@/modules/race-days';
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
