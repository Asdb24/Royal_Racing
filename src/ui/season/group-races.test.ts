import { describe, expect, it } from 'vitest';
import type { RaceListItem } from '@/modules/race-days';
import { groupRacesByMonthAndDay } from './group-races';

function sampleRace(overrides: Partial<RaceListItem>): RaceListItem {
  return {
    id: 1,
    slug: 'sample-race',
    nameEn: 'Sample Race',
    nameJa: null,
    season: 2027,
    raceDaySlug: 'tokyo-2027-05-30',
    venueSlug: 'tokyo',
    venueNameEn: 'Tokyo',
    venueNameJa: '東京',
    country: 'JP',
    region: 'Tokyo',
    timezone: 'Asia/Tokyo',
    onDate: '2027-05-30',
    startsAt: null,
    dateStatus: 'confirmed',
    raceDayDateStatus: 'confirmed',
    status: 'on_sale',
    grade: 'G1',
    localGrade: null,
    discipline: 'gallop',
    pendingGrade: null,
    surface: 'turf',
    distanceM: 2400,
    obstacle: false,
    ...overrides,
  };
}

describe('groupRacesByMonthAndDay', () => {
  it('groups races by month and merges multiple races on the same race day', () => {
    const grouped = groupRacesByMonthAndDay([
      sampleRace({ id: 1, slug: 'tokyo-yushun', dateStatus: 'confirmed' }),
      sampleRace({ id: 2, slug: 'meguro-kinen', grade: 'G2', dateStatus: 'tentative' }),
      sampleRace({
        id: 3,
        slug: 'belmont-stakes',
        raceDaySlug: 'belmont-park-2027-06-05',
        venueSlug: 'belmont-park',
        venueNameEn: 'Belmont Park',
        country: 'US',
        onDate: '2027-06-05',
        dateStatus: 'tentative',
        raceDayDateStatus: 'tentative',
      }),
    ]);

    expect(grouped).toHaveLength(2);
    expect(grouped[0]?.yearMonth).toBe('2027-05');
    expect(grouped[0]?.days).toHaveLength(1);
    expect(grouped[0]?.days[0]?.races).toHaveLength(2);
    expect(grouped[0]?.days[0]?.hasTentative).toBe(true);
    expect(grouped[0]?.days[0]?.allTentative).toBe(false);

    expect(grouped[1]?.yearMonth).toBe('2027-06');
    expect(grouped[1]?.days[0]?.allTentative).toBe(true);
    expect(grouped[0]?.days[0]?.status).toBe('on_sale');
  });

  it('preserves cancelled and closed statuses on grouped race days', () => {
    const grouped = groupRacesByMonthAndDay([
      sampleRace({ id: 10, raceDaySlug: 'cancelled-day', status: 'cancelled' }),
      sampleRace({ id: 11, raceDaySlug: 'closed-day', status: 'closed' }),
    ]);
    expect(grouped[0]?.days[0]?.status).toBe('cancelled');
    expect(grouped[0]?.days[1]?.status).toBe('closed');
  });

  it('keeps allTentative false for a filtered tentative race on a confirmed race day', () => {
    const grouped = groupRacesByMonthAndDay([
      sampleRace({
        id: 20,
        slug: 'filtered-tentative',
        dateStatus: 'tentative',
        raceDayDateStatus: 'confirmed',
      }),
    ]);
    expect(grouped[0]?.days[0]?.hasTentative).toBe(true);
    expect(grouped[0]?.days[0]?.allTentative).toBe(false);
  });
});
