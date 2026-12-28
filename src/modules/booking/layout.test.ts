import { describe, expect, it } from 'vitest';
import { buildStandSeats } from './layout';

describe('buildStandSeats reserved stand', () => {
  it('builds 180 seats across rows A-I with 20 seats per row and 4 blocks of 5', () => {
    const seats = buildStandSeats({ kind: 'reserved', capacity: 180 });
    expect(seats).toHaveLength(180);
    expect(new Set(seats.map((s) => `${s.row}-${s.number}`)).size).toBe(180);

    const rows = [...new Set(seats.map((s) => s.row))];
    expect(rows).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I']);

    for (const s of seats) {
      expect(s.number).toBeGreaterThanOrEqual(1);
      expect(s.number).toBeLessThanOrEqual(20);
      expect(s.block).toBe(Math.floor((s.number - 1) / 5) + 1);
    }
  });

  it('places wheelchair seats at A1 and A20 with companions at A2 and A19', () => {
    const seats = buildStandSeats({ kind: 'reserved', capacity: 180 });
    expect(seats.filter((s) => s.type === 'wheelchair').map((s) => s.row + s.number)).toEqual([
      'A1',
      'A20',
    ]);
    expect(seats.filter((s) => s.type === 'companion').map((s) => s.row + s.number)).toEqual([
      'A2',
      'A19',
    ]);
    expect(seats.filter((s) => s.type === 'standard')).toHaveLength(176);
  });
});

describe('buildStandSeats general stand and validation', () => {
  it('builds 200 standing tickets in row S numbered 1 to 200', () => {
    const seats = buildStandSeats({ kind: 'general', capacity: 200 });
    expect(seats).toHaveLength(200);
    expect(seats.every((s) => s.row === 'S' && s.block === 1 && s.type === 'standard')).toBe(true);
    expect(seats[0]?.number).toBe(1);
    expect(seats[199]?.number).toBe(200);
  });

  it('rejects non-positive capacity', () => {
    expect(() => buildStandSeats({ kind: 'reserved', capacity: 0 })).toThrow(/capacity/i);
    expect(() => buildStandSeats({ kind: 'general', capacity: -5 })).toThrow(/capacity/i);
  });
});
