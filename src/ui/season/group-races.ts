import type { RaceListItem } from '@/modules/race-days';

export interface GroupedRaceDay {
  raceDaySlug: string;
  onDate: string;
  venueSlug: string;
  venueNameEn: string;
  venueNameJa: string | null;
  country: 'US' | 'JP';
  region: string;
  timezone: string;
  status: RaceListItem['status'];
  hasTentative: boolean;
  allTentative: boolean;
  races: RaceListItem[];
}

export interface GroupedRaceMonth {
  yearMonth: string;
  days: GroupedRaceDay[];
}

export function groupRacesByMonthAndDay(
  items: readonly RaceListItem[],
): GroupedRaceMonth[] {
  const months: GroupedRaceMonth[] = [];
  const monthIndex = new Map<string, GroupedRaceMonth>();
  const dayIndex = new Map<string, GroupedRaceDay>();

  for (const race of items) {
    const yearMonth = race.onDate.slice(0, 7);
    let monthGroup = monthIndex.get(yearMonth);
    if (!monthGroup) {
      monthGroup = { yearMonth, days: [] };
      monthIndex.set(yearMonth, monthGroup);
      months.push(monthGroup);
    }

    const dayKey = `${yearMonth}:${race.raceDaySlug}`;
    let dayGroup = dayIndex.get(dayKey);
    if (!dayGroup) {
      dayGroup = {
        raceDaySlug: race.raceDaySlug,
        onDate: race.onDate,
        venueSlug: race.venueSlug,
        venueNameEn: race.venueNameEn,
        venueNameJa: race.venueNameJa,
        country: race.country,
        region: race.region,
        timezone: race.timezone,
        status: race.status,
        hasTentative: false,
        allTentative: race.raceDayDateStatus === 'tentative',
        races: [],
      };
      dayIndex.set(dayKey, dayGroup);
      monthGroup.days.push(dayGroup);
    }

    dayGroup.races.push(race);
    if (race.raceDayDateStatus === 'confirmed') {
      dayGroup.allTentative = false;
    }
    if (race.dateStatus === 'tentative') {
      dayGroup.hasTentative = true;
    } else {
      dayGroup.allTentative = false;
    }
  }

  return months;
}
