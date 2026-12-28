import { describe, expect, it } from 'vitest';
import { formatDistance } from './distance';

describe('formatDistance', () => {
  it('formats metres according to locale conventions', () => {
    expect(formatDistance(2400, 'en')).toBe('2,400 m');
    expect(formatDistance(2400, 'ja')).toBe('2,400m');
    expect(formatDistance(2400, 'vi')).toBe('2.400 m');
  });

  it('omits US imperial units for Japanese races or non-English locales', () => {
    expect(formatDistance(2400, 'en', { country: 'JP' })).toBe('2,400 m');
    expect(formatDistance(2012, 'ja', { country: 'US' })).toBe('2,012m');
    expect(formatDistance(2012, 'vi', { country: 'US' })).toBe('2.012 m');
  });

  it('appends furlongs for US races under one mile in English', () => {
    expect(formatDistance(1207, 'en', { country: 'US' })).toBe('1,207 m (6 furlongs)');
    expect(formatDistance(1106, 'en', { country: 'US' })).toBe('1,106 m (5.5 furlongs)');
    expect(formatDistance(1408, 'en', { country: 'US' })).toBe('1,408 m (7 furlongs)');
  });

  it('appends miles with racing fractions for US races of one mile or more in English', () => {
    expect(formatDistance(1609, 'en', { country: 'US' })).toBe('1,609 m (1 mile)');
    expect(formatDistance(1710, 'en', { country: 'US' })).toBe('1,710 m (1 1/16 miles)');
    expect(formatDistance(1811, 'en', { country: 'US' })).toBe('1,811 m (1 1/8 miles)');
    expect(formatDistance(1911, 'en', { country: 'US' })).toBe('1,911 m (1 3/16 miles)');
    expect(formatDistance(2012, 'en', { country: 'US' })).toBe('2,012 m (1 1/4 miles)');
    expect(formatDistance(2414, 'en', { country: 'US' })).toBe('2,414 m (1 1/2 miles)');
  });
});
