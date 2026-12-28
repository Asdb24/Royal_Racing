import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DISPLAY_PREFS,
  DISPLAY_PREFS_COOKIE,
  parseDisplayPrefsCookie,
  serializeDisplayPrefsCookie,
} from '@/ui/display-prefs-cookie';

describe('display-prefs-cookie', () => {
  it('falls back to defaults for missing or invalid cookie values', () => {
    expect(parseDisplayPrefsCookie(undefined)).toEqual(DEFAULT_DISPLAY_PREFS);
    expect(parseDisplayPrefsCookie('')).toEqual(DEFAULT_DISPLAY_PREFS);
    expect(parseDisplayPrefsCookie('not-valid')).toEqual(DEFAULT_DISPLAY_PREFS);
    expect(parseDisplayPrefsCookie('size=huge;contrast=neon;motion=fast')).toEqual(
      DEFAULT_DISPLAY_PREFS,
    );
  });

  it('round-trips valid display preferences cleanly', () => {
    const prefs = {
      size: 'largest',
      contrast: 'high',
      motion: 'off',
    } as const;
    const serialized = serializeDisplayPrefsCookie(prefs);
    expect(DISPLAY_PREFS_COOKIE).toBe('rr_prefs');
    expect(parseDisplayPrefsCookie(serialized)).toEqual(prefs);
  });

  it('preserves valid fields even when another field is invalid', () => {
    expect(parseDisplayPrefsCookie('size=large&contrast=bad&motion=off')).toEqual({
      size: 'large',
      contrast: 'default',
      motion: 'off',
    });
  });

  it('uses the last value when duplicate keys appear in one cookie', () => {
    expect(parseDisplayPrefsCookie('size=largest&size=normal&contrast=high&contrast=default')).toEqual({
      size: 'normal',
      contrast: 'default',
      motion: 'default',
    });
    expect(parseDisplayPrefsCookie('size=normal&size=largest&motion=off&motion=default')).toEqual({
      size: 'largest',
      contrast: 'default',
      motion: 'default',
    });
  });
});
