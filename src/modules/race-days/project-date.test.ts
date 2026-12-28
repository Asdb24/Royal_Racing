import { describe, expect, it } from 'vitest';
import { FIXED_RACE_DATE_RULES, projectRaceDate } from './project-date';

describe('projectRaceDate', () => {
  it('applies fixed calendar rules for Kentucky Derby and Kentucky Oaks', () => {
    expect(FIXED_RACE_DATE_RULES.has('kentucky-derby')).toBe(true);
    expect(FIXED_RACE_DATE_RULES.has('kentucky-oaks')).toBe(true);
    expect(projectRaceDate('2027-05-01', 2028, { country: 'US', dayRaceSlugs: ['kentucky-derby'] })).toBe('2028-05-06');
    expect(projectRaceDate('2027-04-30', 2028, { country: 'US', dayRaceSlugs: ['kentucky-oaks'] })).toBe('2028-05-05');
    expect(projectRaceDate('2026-05-02', 2027, { country: 'US', dayRaceSlugs: ['kentucky-derby'] })).toBe('2027-05-01');
    expect(projectRaceDate('2026-05-01', 2027, { country: 'US', dayRaceSlugs: ['kentucky-oaks'] })).toBe('2027-04-30');
  });

  it('moves co-located races on Derby or Oaks day with the anchor race', () => {
    expect(
      projectRaceDate('2027-05-01', 2028, {
        country: 'US',
        dayRaceSlugs: ['turf-classic-stakes', 'kentucky-derby'],
      }),
    ).toBe('2028-05-06');
    expect(
      projectRaceDate('2027-04-30', 2028, {
        country: 'US',
        dayRaceSlugs: ['la-troienne-stakes', 'kentucky-oaks'],
      }),
    ).toBe('2028-05-05');
  });

  it('adds 364 days per year for standard races', () => {
    expect(projectRaceDate('2027-05-30', 2028, { country: 'JP' })).toBe('2028-05-28');
    expect(projectRaceDate('2027-12-26', 2028, { country: 'JP' })).toBe('2028-12-24');
    expect(projectRaceDate('2026-10-12', 2027, { country: 'JP' })).toBe('2027-10-11');
  });

  it('shifts December 25 to December 26 only for US races', () => {
    expect(projectRaceDate('2026-12-26', 2027, { country: 'US' })).toBe('2027-12-26');
    expect(projectRaceDate('2026-12-26', 2027, { country: 'JP' })).toBe('2027-12-25');
  });

  it('keeps projected dates inside target year while preserving weekday', () => {
    // 2027-01-01 (Fri) + 364 = 2027-12-31 (Fri) -> shifted +7 to 2028-01-07 (Fri)
    expect(projectRaceDate('2027-01-01', 2028, { country: 'US' })).toBe('2028-01-07');
  });
});
