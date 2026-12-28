import { afterEach, describe, expect, it } from 'vitest';
import {
  clearFlipPositions,
  computeFlipDeltas,
  consumeFlipPositions,
  saveFlipPositions,
} from './catalog-flip-store';

afterEach(() => {
  clearFlipPositions();
});

describe('computeFlipDeltas', () => {
  it('returns non-zero deltaY for surviving items that moved more than 1px', () => {
    const prev = new Map<string, number>([
      ['tokyo', 100],
      ['nakayama', 200],
      ['kyoto', 300],
      ['closed-old', 400],
    ]);
    const next = new Map<string, number>([
      ['tokyo', 100.4],
      ['nakayama', 100],
      ['kyoto', 380],
      ['new-track', 220],
    ]);

    const deltas = computeFlipDeltas(prev, next);
    expect([...deltas.entries()]).toEqual([
      ['nakayama', 100],
      ['kyoto', -80],
    ]);
  });

  it('returns empty map when no items overlap', () => {
    const prev = new Map<string, number>([['a', 50]]);
    const next = new Map<string, number>([['b', 150]]);
    expect(computeFlipDeltas(prev, next).size).toBe(0);
  });
});

describe('saveFlipPositions and consumeFlipPositions', () => {
  it('consumes saved snapshot once and clears it', () => {
    const snapshot = new Map<string, number>([['tokyo', 120]]);
    saveFlipPositions('venues', snapshot);

    const first = consumeFlipPositions('venues');
    expect(first?.get('tokyo')).toBe(120);
    expect(consumeFlipPositions('venues')).toBeNull();
  });

  it('keeps independent snapshots per listId', () => {
    saveFlipPositions('venues', new Map([['tokyo', 100]]));
    saveFlipPositions('horses', new Map([['deep-impact', 240]]));

    expect(consumeFlipPositions('horses')?.get('deep-impact')).toBe(240);
    expect(consumeFlipPositions('venues')?.get('tokyo')).toBe(100);
  });
});
