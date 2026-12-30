import { describe, expect, it } from 'vitest';
import { parseDiscountPercent } from './discount-percent';

describe('parseDiscountPercent', () => {
  it.each([
    ['0', 0], ['10', 1000], ['7.5', 750], ['7,5', 750], ['12.25', 1225], [' 50 ', 5000], ['0.05', 5],
  ])('reads %s as %i basis points', (raw, bps) => {
    expect(parseDiscountPercent(raw)).toBe(bps);
  });

  it.each(['', '-5', '1.234', '10%', 'ten', '1e2', '.5'])('refuses "%s"', (raw) => {
    expect(parseDiscountPercent(raw)).toBeNull();
  });
});
