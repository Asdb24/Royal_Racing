import { describe, expect, it } from 'vitest';
import { standDisplayName, standNameKey, type StandCode } from './stand-names';

const CODES: StandCode[] = ['bend', 'main', 'finish', 'standing'];

describe('stand names', () => {
  it('never calls a stand after a bend where the course is straight', () => {
    for (const code of CODES) {
      const name = standDisplayName(code, 'straight');
      expect(name.en).not.toMatch(/bend|turn/i);
      expect(name.ja).not.toMatch(/コーナー/);
      expect(name.vi).not.toMatch(/khúc cua/i);
    }
    expect(standDisplayName('bend', 'straight').en).toBe('First hill stand');
    expect(standNameKey('bend', 'straight')).toBe('straightStands.bend');
  });

  it('uses one set of names on left-handed and right-handed courses', () => {
    for (const code of CODES) {
      expect(standDisplayName(code, 'left')).toEqual(standDisplayName(code, 'right'));
      expect(standNameKey(code, 'left')).toBe(`stands.${code}`);
    }
    expect(standDisplayName('main', 'left')).toEqual({
      en: 'Main stand',
      ja: 'メインスタンド',
      vi: 'Khán đài Chính',
    });
  });
});
