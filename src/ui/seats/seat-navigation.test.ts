import { describe, expect, it } from 'vitest';
import { getSeatLabels } from './labels';
import {
  formatSeatAriaLabel,
  getInitialActiveSeatKey,
  resolveSeatKeyMove,
} from './seat-navigation';
import type { SeatItem } from './types';

function makeSeat(row: string, number: number, state: SeatItem['state'] = 'free', type: SeatItem['type'] = 'standard'): SeatItem {
  const block = (Math.floor((number - 1) / 5) + 1) as 1 | 2 | 3 | 4;
  return { id: `${row}${number}`, row, number, block, type, state };
}

describe('resolveSeatKeyMove', () => {
  const fullSet = new Set<string>();
  for (const r of ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I']) {
    for (let c = 1; c <= 20; c += 1) fullSet.add(`${r}${c}`);
  }

  it('moves with arrow keys including across sold seats', () => {
    expect(resolveSeatKeyMove('E5', 'ArrowRight', false, fullSet)).toBe('E6');
    expect(resolveSeatKeyMove('E5', 'ArrowLeft', false, fullSet)).toBe('E4');
    expect(resolveSeatKeyMove('E5', 'ArrowUp', false, fullSet)).toBe('D5');
    expect(resolveSeatKeyMove('E5', 'ArrowDown', false, fullSet)).toBe('F5');
  });

  it('clamps at boundaries without wrapping or leaving the map', () => {
    expect(resolveSeatKeyMove('A1', 'ArrowLeft', false, fullSet)).toBe('A1');
    expect(resolveSeatKeyMove('A1', 'ArrowUp', false, fullSet)).toBe('A1');
    expect(resolveSeatKeyMove('I20', 'ArrowRight', false, fullSet)).toBe('I20');
    expect(resolveSeatKeyMove('I20', 'ArrowDown', false, fullSet)).toBe('I20');
  });

  it('handles Home, End, Ctrl+Home, and Ctrl+End', () => {
    expect(resolveSeatKeyMove('E12', 'Home', false, fullSet)).toBe('E1');
    expect(resolveSeatKeyMove('E12', 'End', false, fullSet)).toBe('E20');
    expect(resolveSeatKeyMove('E12', 'Home', true, fullSet)).toBe('A1');
    expect(resolveSeatKeyMove('E12', 'End', true, fullSet)).toBe('I20');
  });

  it('skips missing seats gracefully in sparse datasets', () => {
    const sparse = new Set(['E1', 'E4', 'G1']);
    expect(resolveSeatKeyMove('E1', 'ArrowRight', false, sparse)).toBe('E4');
    expect(resolveSeatKeyMove('E4', 'ArrowLeft', false, sparse)).toBe('E1');
    expect(resolveSeatKeyMove('E1', 'ArrowDown', false, sparse)).toBe('G1');
    expect(resolveSeatKeyMove('E1', 'ArrowUp', false, sparse)).toBe('E1');
    expect(resolveSeatKeyMove('E1', 'Tab', false, sparse)).toBeNull();
  });
});

describe('getInitialActiveSeatKey', () => {
  const seats = [makeSeat('A', 1, 'sold'), makeSeat('E', 9, 'free'), makeSeat('E', 10, 'free')];

  it('prefers explicit activeSeat when present', () => {
    expect(getInitialActiveSeatKey(seats, { row: 'E', number: 10 }, new Set())).toBe('E10');
  });

  it('falls back to first selected seat, then first free seat, then first seat', () => {
    expect(getInitialActiveSeatKey(seats, null, new Set(['E9']))).toBe('E9');
    expect(getInitialActiveSeatKey(seats, null, new Set())).toBe('E9');
    expect(getInitialActiveSeatKey([makeSeat('A', 1, 'sold')], null, new Set())).toBe('A1');
    expect(getInitialActiveSeatKey([], null, new Set())).toBeNull();
  });
});

describe('formatSeatAriaLabel', () => {
  it('announces stand, row, seat, type, price, and state in en, ja, and vi', () => {
    const soldSeat = makeSeat('A', 1, 'sold', 'wheelchair');
    const enLabel = formatSeatAriaLabel(soldSeat, 'Finish stand', 28000, 'USD', 'en', getSeatLabels('en'));
    expect(enLabel).toContain('Finish stand');
    expect(enLabel).toContain('row A');
    expect(enLabel).toContain('seat 1');
    expect(enLabel).toContain('wheelchair space');
    expect(enLabel).toContain('$280');
    expect(enLabel).toContain('sold');

    const jaLabel = formatSeatAriaLabel(makeSeat('E', 9, 'held'), 'ゴール前スタンド', 30000, 'JPY', 'ja', getSeatLabels('ja'));
    expect(jaLabel).toContain('ゴール前スタンド');
    expect(jaLabel).toContain('E列9番');
    expect(jaLabel).toContain('¥30,000');
    expect(jaLabel).toContain('確保中');

    const viLabel = formatSeatAriaLabel(makeSeat('A', 2, 'mine', 'companion'), 'Khán đài Đích', 28000, 'USD', 'vi', getSeatLabels('vi'));
    expect(viLabel).toContain('Khán đài Đích');
    expect(viLabel).toContain('hàng A');
    expect(viLabel).toContain('ghế 2');
    expect(viLabel).toContain('ghế người đi cùng');
    expect(viLabel).toContain('đang chọn');
  });
});
