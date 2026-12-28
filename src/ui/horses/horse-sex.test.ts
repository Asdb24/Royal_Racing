import { describe, expect, it } from 'vitest';
import { resolveHorseSexKey } from './horse-sex';

describe('resolveHorseSexKey', () => {
  it('returns gelding regardless of age or activity', () => {
    expect(resolveHorseSexKey({ sex: 'gelding', foaledYear: 2024, active: true }, 2026)).toBe('gelding');
    expect(resolveHorseSexKey({ sex: 'gelding', foaledYear: 2010, active: false }, 2026)).toBe('gelding');
  });

  it('distinguishes colt/stallion and filly/mare for active young vs older or retired horses', () => {
    expect(resolveHorseSexKey({ sex: 'horse', foaledYear: 2002, active: false }, 2026)).toBe('stallion');
    expect(resolveHorseSexKey({ sex: 'horse', foaledYear: 2023, active: true }, 2026)).toBe('colt');
    expect(resolveHorseSexKey({ sex: 'horse', foaledYear: 2022, active: true }, 2026)).toBe('colt');
    expect(resolveHorseSexKey({ sex: 'horse', foaledYear: 2020, active: true }, 2026)).toBe('stallion');
    expect(resolveHorseSexKey({ sex: 'mare', foaledYear: 2023, active: true }, 2026)).toBe('filly');
    expect(resolveHorseSexKey({ sex: 'mare', foaledYear: 2021, active: true }, 2026)).toBe('mare');
    expect(resolveHorseSexKey({ sex: 'mare', foaledYear: 2022, active: false }, 2026)).toBe('mare');
  });
});
