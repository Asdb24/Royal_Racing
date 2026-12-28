import { describe, expect, it } from 'vitest';
import { resolveHorseNameJa } from './horse-name';

describe('resolveHorseNameJa', () => {
  it('keeps Japanese names for Japanese horses across all locales', () => {
    const deepImpact = { country: 'JP', nameJa: 'ディープインパクト' };
    expect(resolveHorseNameJa(deepImpact, 'en')).toBe('ディープインパクト');
    expect(resolveHorseNameJa(deepImpact, 'vi')).toBe('ディープインパクト');
    expect(resolveHorseNameJa(deepImpact, 'ja')).toBe('ディープインパクト');
  });

  it('hides katakana names for US horses on en and vi locales', () => {
    const affirmed = { country: 'US', nameJa: 'アファームド' };
    const aristides = { country: 'US', nameJa: 'アリスティデス' };
    expect(resolveHorseNameJa(affirmed, 'en')).toBeNull();
    expect(resolveHorseNameJa(affirmed, 'vi')).toBeNull();
    expect(resolveHorseNameJa(aristides, 'en')).toBeNull();
    expect(resolveHorseNameJa(aristides, 'vi')).toBeNull();
  });

  it('keeps Japanese katakana names for US horses on the ja locale', () => {
    expect(resolveHorseNameJa({ country: 'US', nameJa: 'アファームド' }, 'ja')).toBe('アファームド');
    expect(resolveHorseNameJa({ country: 'US', nameJa: '  ' }, 'ja')).toBeNull();
    expect(resolveHorseNameJa({ country: 'US', nameJa: null }, 'ja')).toBeNull();
  });
});
