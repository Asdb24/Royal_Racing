import { describe, expect, it } from 'vitest';
import { normalizeFullWidthAlnum, normalizeJapaneseRaceName } from './normalize-ja';

describe('normalizeFullWidthAlnum', () => {
  it('converts full-width ASCII letters and digits to half-width', () => {
    expect(normalizeFullWidthAlnum('ＪＢＣ２歳優駿')).toBe('JBC2歳優駿');
    expect(normalizeFullWidthAlnum('ＢＳＮ賞')).toBe('BSN賞');
    expect(normalizeFullWidthAlnum('全日本２歳優駿')).toBe('全日本2歳優駿');
    expect(normalizeFullWidthAlnum('ａｂｃ０９')).toBe('abc09');
  });

  it('preserves full-width Japanese parentheses and kana/kanji', () => {
    expect(normalizeFullWidthAlnum('天皇賞（春）')).toBe('天皇賞（春）');
    expect(normalizeFullWidthAlnum('天皇賞（秋）')).toBe('天皇賞（秋）');
  });
});

describe('normalizeJapaneseRaceName', () => {
  it.each([
    ['フェアリーS', 'フェアリーステークス'],
    ['小倉牝馬S', '小倉牝馬ステークス'],
    ['函館2歳S', '函館2歳ステークス'],
    ['キャピタルS', 'キャピタルステークス'],
    ['エプソムC', 'エプソムカップ'],
    ['ジャパンC', 'ジャパンカップ'],
    ['NHKマイルC', 'NHKマイルカップ'],
    ['京成杯オータムH', '京成杯オータムハンデキャップ'],
    ['アメリカJCC', 'アメリカジョッキークラブカップ'],
    ['ダービー卿チャレンジT', 'ダービー卿チャレンジトロフィー'],
    ['ニュージーランドT', 'ニュージーランドトロフィー'],
    ['アイルランドT', 'アイルランドトロフィー'],
    ['阪神ジュベナイルF', '阪神ジュベナイルフィリーズ'],
    ['ＪＢＣクラシック', 'JBCクラシック'],
    ['ＪＢＣ２歳優駿', 'JBC2歳優駿'],
    ['全日本２歳優駿', '全日本2歳優駿'],
    ['ＢＳＮ賞', 'BSN賞'],
    ['ウッドバイン競馬場賞パラダイスステークス', 'パラダイスステークス'],
  ])('normalizes %s -> %s', (input, expected) => {
    expect(normalizeJapaneseRaceName(input)).toBe(expected);
  });

  it.each([
    'NHK',
    'JBC',
    'CBC賞',
    'BSN賞',
    'ラジオNIKKEI賞',
    '日本ダービー',
    '有馬記念',
    '天皇賞(春)',
    '中山グランドジャンプ',
    'スパーキングレディーカップ',
  ])('leaves %s intact', (input) => {
    expect(normalizeJapaneseRaceName(input)).toBe(input);
  });

  it('does not corrupt trailing multi-letter acronyms', () => {
    expect(normalizeJapaneseRaceName('テストNHK')).toBe('テストNHK');
    expect(normalizeJapaneseRaceName('テストJBC')).toBe('テストJBC');
    expect(normalizeJapaneseRaceName('テストAC')).toBe('テストAC');
    expect(normalizeJapaneseRaceName('テストAS')).toBe('テストAS');
    expect(normalizeJapaneseRaceName('テストAH')).toBe('テストAH');
  });

  it('is idempotent', () => {
    const samples = [
      'フェアリーS',
      'エプソムC',
      'アメリカJCC',
      '京成杯オータムH',
      'ＪＢＣ２歳優駿',
      'ウッドバイン競馬場賞パラダイスステークス',
    ];
    for (const sample of samples) {
      const once = normalizeJapaneseRaceName(sample);
      expect(normalizeJapaneseRaceName(once)).toBe(once);
    }
  });
});
