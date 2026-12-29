import { describe, expect, it } from 'vitest';
import type { RaceDayDetail } from '@/modules/race-days';
import { resolveRaceDayDiscipline } from './race-day-discipline';

function makeDay(
  venueDiscipline: RaceDayDetail['venue']['discipline'],
  direction: RaceDayDetail['venue']['direction'],
  raceDiscipline: RaceDayDetail['races'][number]['discipline'],
): Pick<RaceDayDetail, 'venue' | 'races'> {
  return {
    venue: {
      discipline: venueDiscipline,
      direction,
    } as RaceDayDetail['venue'],
    races: [
      {
        id: 1,
        slug: 'test-race',
        grade: 'G1',
        discipline: raceDiscipline,
        dateStatus: 'confirmed',
        startsAt: null,
        distanceM: 1600,
      } as RaceDayDetail['races'][number],
    ],
  };
}

describe('resolveRaceDayDiscipline', () => {
  it('detects harness on dual-discipline venues like Meadowlands', () => {
    expect(resolveRaceDayDiscipline(makeDay('gallop', 'left', 'harness'))).toBe('harness');
  });

  it('detects banei for Obihiro straight course without assuming every straight venue is banei', () => {
    expect(resolveRaceDayDiscipline(makeDay('banei', 'straight', 'banei'))).toBe('banei');
    expect(resolveRaceDayDiscipline(makeDay('gallop', 'straight', 'gallop'))).toBe('gallop');
  });

  it('keeps gallop for standard venues like Churchill Downs', () => {
    expect(resolveRaceDayDiscipline(makeDay('gallop', 'left', 'gallop'))).toBe('gallop');
  });
});
