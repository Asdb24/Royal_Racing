import { describe, expect, it } from 'vitest';
import { isDevShowcaseEnabled } from './dev-guard';

describe('isDevShowcaseEnabled', () => {
  it('enables the showcase only when NODE_ENV is development', () => {
    expect(isDevShowcaseEnabled('development')).toBe(true);
    expect(isDevShowcaseEnabled('production')).toBe(false);
    expect(isDevShowcaseEnabled('test')).toBe(false);
    expect(isDevShowcaseEnabled(undefined)).toBe(false);
  });
});
