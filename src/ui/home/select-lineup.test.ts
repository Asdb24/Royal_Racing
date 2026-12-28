import { describe, expect, it } from 'vitest';
import { selectRaceLineup, type HorseCandidate } from './select-lineup';

function makeHorse(overrides: Partial<HorseCandidate> & { slug: string }): HorseCandidate {
  return {
    name: overrides.slug,
    nameJa: null,
    active: false,
    legend: false,
    wins: 5,
    silkPattern: 'chevron',
    silkColorA: '#1B3FD6',
    silkColorB: '#FFFFFF',
    ...overrides,
  };
}

function makeMixedField(): HorseCandidate[] {
  const patterns = ['chevron', 'hoop', 'diamond', 'spot'] as const;
  return [
    ...Array.from({ length: 6 }, (_, i) =>
      makeHorse({
        slug: `active-${i}`, active: true, wins: 10 - i,
        silkPattern: patterns[i % 4]!, silkColorA: `#0${i}3355`, silkColorB: '#FFFFFF',
      }),
    ),
    ...Array.from({ length: 6 }, (_, i) =>
      makeHorse({
        slug: `legend-${i}`, active: false, legend: true, wins: 25 - i,
        silkPattern: patterns[(i + 2) % 4]!, silkColorA: `#8${i}2211`, silkColorB: '#FEF08A',
      }),
    ),
  ];
}

describe('selectRaceLineup', () => {
  it('selects exactly 8 unique horses with active runners included', () => {
    const lineup = selectRaceLineup(makeMixedField(), 8);
    expect(lineup).toHaveLength(8);
    expect(new Set(lineup.map((h) => h.slug)).size).toBe(8);
    expect(lineup.some((h) => h.active)).toBe(true);
    expect(lineup.filter((h) => h.active)).toHaveLength(4);
    expect(lineup.map((h) => h.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('prefers horses with distinct silks so no two look alike', () => {
    const horses: HorseCandidate[] = [
      makeHorse({ slug: 'a1', active: true, wins: 12, silkColorA: '#112233' }),
      makeHorse({ slug: 'a2', active: true, wins: 11, silkColorA: '#112233' }),
      makeHorse({ slug: 'a3', active: true, wins: 10, silkPattern: 'hoop', silkColorA: '#AA1122' }),
      makeHorse({ slug: 'a4', active: true, wins: 9, silkPattern: 'diamond', silkColorA: '#116633' }),
      makeHorse({ slug: 'a5', active: true, wins: 8, silkPattern: 'spot', silkColorA: '#553388' }),
      makeHorse({ slug: 'l1', legend: true, wins: 30, silkColorA: '#224488' }),
      makeHorse({ slug: 'l2', legend: true, wins: 29, silkPattern: 'hoop', silkColorA: '#CC5500' }),
      makeHorse({ slug: 'l3', legend: true, wins: 28, silkPattern: 'diamond', silkColorA: '#333333' }),
      makeHorse({ slug: 'l4', legend: true, wins: 27, silkPattern: 'spot', silkColorA: '#005566' }),
    ];

    const lineup = selectRaceLineup(horses, 8);
    expect(lineup).toHaveLength(8);
    expect(lineup.map((h) => h.slug)).not.toContain('a2');
  });

  it('deduplicates repeated slugs in input', () => {
    const dup = makeHorse({ slug: 'same-horse', active: true, wins: 10 });
    const rest = Array.from({ length: 7 }, (_, i) =>
      makeHorse({ slug: `other-${i}`, active: i < 2, legend: i >= 2, wins: 9 - i, silkColorA: `#1${i}4466` }),
    );
    const lineup = selectRaceLineup([dup, dup, ...rest], 8);
    expect(lineup).toHaveLength(8);
    expect(new Set(lineup.map((h) => h.slug)).size).toBe(8);
  });
});
