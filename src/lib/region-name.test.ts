import { describe, expect, it } from 'vitest';
import { regionName } from './region-name';

describe('regionName', () => {
  it('returns the region string temporarily across locales until catalog table merges', () => {
    expect(regionName('Kentucky', 'en')).toBe('Kentucky');
    expect(regionName('Tokyo', 'ja')).toBe('Tokyo');
    expect(regionName('California', 'vi')).toBe('California');
  });
});
