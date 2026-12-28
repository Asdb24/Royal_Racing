import { expect, it } from 'vitest';
import { parseRubySegments } from '@/i18n/ruby';

it('keeps pure katakana as plain text with zero ruby segments', () => {
  expect(parseRubySegments('ハロン')).toEqual([{ kind: 'text', text: 'ハロン' }]);
});

it('parses kanji-only ruby segments in mixed Japanese terms', () => {
  expect(parseRubySegments('リステッド[競走|きょうそう]')).toEqual([
    { kind: 'text', text: 'リステッド' },
    { kind: 'ruby', base: '競走', reading: 'きょうそう' },
  ]);

  expect(parseRubySegments('[指定席|していせき]・[立|た]ち[見|み]')).toEqual([
    { kind: 'ruby', base: '指定席', reading: 'していせき' },
    { kind: 'text', text: '・' },
    { kind: 'ruby', base: '立', reading: 'た' },
    { kind: 'text', text: 'ち' },
    { kind: 'ruby', base: '見', reading: 'み' },
  ]);
});

it('handles plain terms without annotations and multiple adjacent pairs', () => {
  expect(parseRubySegments('[芝|しば]・ダート')).toEqual([
    { kind: 'ruby', base: '芝', reading: 'しば' },
    { kind: 'text', text: '・ダート' },
  ]);
});
