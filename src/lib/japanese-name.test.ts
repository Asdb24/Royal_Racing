import { describe, expect, it } from 'vitest';
import { japaneseNameFor } from './japanese-name';

describe('japaneseNameFor', () => {
  it('keeps Japanese names for Japanese horses across all locales', () => {
    const deepImpact = { country: 'JP', nameJa: 'ディープインパクト' };
    expect(japaneseNameFor(deepImpact.nameJa, deepImpact.country, 'en')).toBe('ディープインパクト');
    expect(japaneseNameFor(deepImpact.nameJa, deepImpact.country, 'vi')).toBe('ディープインパクト');
    expect(japaneseNameFor(deepImpact.nameJa, deepImpact.country, 'ja')).toBe('ディープインパクト');
  });

  it('hides katakana names for US horses on en and vi locales', () => {
    const affirmed = { country: 'US', nameJa: 'アファームド' };
    const aristides = { country: 'US', nameJa: 'アリスティデス' };
    expect(japaneseNameFor(affirmed.nameJa, affirmed.country, 'en')).toBeNull();
    expect(japaneseNameFor(affirmed.nameJa, affirmed.country, 'vi')).toBeNull();
    expect(japaneseNameFor(aristides.nameJa, aristides.country, 'en')).toBeNull();
    expect(japaneseNameFor(aristides.nameJa, aristides.country, 'vi')).toBeNull();
  });

  it('keeps Japanese katakana names for US horses on the ja locale', () => {
    expect(japaneseNameFor('アファームド', 'US', 'ja')).toBe('アファームド');
    expect(japaneseNameFor('  ', 'US', 'ja')).toBeNull();
    expect(japaneseNameFor(null, 'US', 'ja')).toBeNull();
  });
});
