import { describe, expect, it } from 'vitest';
import {
  DATE_RULES,
  evaluateFixedDateRule,
  FIXED_DATE_RULES,
  isFixedDateRule,
  projectRaceDate,
} from './project-date';

describe('projectRaceDate', () => {
  it('exposes the validated fixed date rule set and evaluates rules cleanly', () => {
    expect(FIXED_DATE_RULES).toEqual(['first-sat-may', 'day-before-first-sat-may']);
    expect(DATE_RULES).toEqual(['first-sat-may', 'day-before-first-sat-may', 'offset-from-anchor']);
    expect(isFixedDateRule('first-sat-may')).toBe(true);
    expect(isFixedDateRule('day-before-first-sat-may')).toBe(true);
    expect(isFixedDateRule('offset-from-anchor')).toBe(false);
    expect(evaluateFixedDateRule('first-sat-may', 2028)).toBe('2028-05-06');
    expect(evaluateFixedDateRule('day-before-first-sat-may', 2028)).toBe('2028-05-05');
    expect(evaluateFixedDateRule('first-sat-may', 2027)).toBe('2027-05-01');
    expect(evaluateFixedDateRule('day-before-first-sat-may', 2027)).toBe('2027-04-30');
  });

  it('applies fixed calendar rules passed via dayDateRules regardless of order', () => {
    expect(
      projectRaceDate('2027-05-01', 2028, {
        country: 'US',
        dayDateRules: [null, 'first-sat-may'],
      }),
    ).toBe('2028-05-06');
    expect(
      projectRaceDate('2027-04-30', 2028, {
        country: 'US',
        dayDateRules: ['day-before-first-sat-may', undefined],
      }),
    ).toBe('2028-05-05');
    expect(
      projectRaceDate('2027-05-01', 2028, {
        country: 'US',
        dayDateRules: ['day-before-first-sat-may', 'first-sat-may'],
      }),
    ).toBe('2028-05-06');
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
