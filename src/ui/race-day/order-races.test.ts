import { describe, expect, it } from 'vitest';
import type { RaceDayDetail } from '@/modules/race-days';
import { orderRaceDayProgram } from './order-races';

function race(overrides: Partial<RaceDayDetail['races'][number]>): RaceDayDetail['races'][number] {
  return {
    id: 1,
    seriesId: 1,
    slug: 'race-a',
    nameEn: 'Race A',
    nameJa: null,
    season: 2027,
    startsAt: null,
    dateStatus: 'tentative',
    grade: 'G2',
    localGrade: null,
    discipline: 'gallop',
    pendingGrade: null,
    surface: 'dirt',
    distanceM: 1609,
    obstacle: false,
    sourceUrl: 'https://example.com',
    ...overrides,
  };
}

describe('orderRaceDayProgram', () => {
  it('promotes the highest-grade confirmed/timed race as headline and orders rest by time then grade', () => {
    const program = orderRaceDayProgram([
      race({ id: 1, slug: 'american-turf', nameEn: 'American Turf Stakes', grade: 'G1', distanceM: 1710 }),
      race({ id: 2, slug: 'pat-day-mile', nameEn: 'Pat Day Mile Stakes', grade: 'G2', startsAt: new Date('2027-05-01T19:00:00Z') }),
      race({ id: 3, slug: 'early-g3', nameEn: 'Early G3', grade: 'G3', startsAt: new Date('2027-05-01T16:30:00Z') }),
      race({
        id: 4,
        slug: 'kentucky-derby',
        nameEn: 'Kentucky Derby',
        grade: 'G1',
        dateStatus: 'confirmed',
        startsAt: new Date('2027-05-01T22:57:00Z'),
        distanceM: 2012,
      }),
      race({ id: 5, slug: 'knicks-go', nameEn: 'Knicks Go', grade: 'L' }),
    ]);

    expect(program.headline?.slug).toBe('kentucky-derby');
    expect(program.supporting.map((r) => r.slug)).toEqual([
      'early-g3',
      'pat-day-mile',
      'american-turf',
      'knicks-go',
    ]);
  });

  it('handles empty race arrays safely', () => {
    expect(orderRaceDayProgram([])).toEqual({ headline: undefined, supporting: [] });
  });

  it('orders ungraded races strictly after G1-L and handles all-ungraded days deterministically', () => {
    const mixed = orderRaceDayProgram([
      race({ id: 1, slug: 'local-only', grade: null, localGrade: 'BG1', distanceM: 200 }),
      race({ id: 2, slug: 'listed-race', grade: 'L', distanceM: 1800 }),
    ]);
    expect(mixed.headline?.slug).toBe('listed-race');
    expect(mixed.supporting.map((r) => r.slug)).toEqual(['local-only']);

    const allLocal = orderRaceDayProgram([
      race({ id: 10, slug: 'z-race', grade: null, localGrade: null, distanceM: 1609 }),
      race({ id: 11, slug: 'a-race', grade: null, localGrade: null, distanceM: 1609 }),
    ]);
    expect(allLocal.headline?.slug).toBe('a-race');
    expect(allLocal.supporting.map((r) => r.slug)).toEqual(['z-race']);
  });
});
