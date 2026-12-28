import type { Locale } from '@/i18n/routing';

export const JA_REGION_NAMES: Readonly<Record<string, string>> = {
  // Japan prefectures (16)
  Aichi: '愛知県',
  Chiba: '千葉県',
  Fukuoka: '福岡県',
  Fukushima: '福島県',
  Gifu: '岐阜県',
  Hokkaido: '北海道',
  Hyogo: '兵庫県',
  Ishikawa: '石川県',
  Iwate: '岩手県',
  Kanagawa: '神奈川県',
  Kochi: '高知県',
  Kyoto: '京都府',
  Niigata: '新潟県',
  Saga: '佐賀県',
  Saitama: '埼玉県',
  Tokyo: '東京都',
  // United States (36)
  Arizona: 'アリゾナ州',
  Arkansas: 'アーカンソー州',
  California: 'カリフォルニア州',
  Colorado: 'コロラド州',
  Delaware: 'デラウェア州',
  Florida: 'フロリダ州',
  Idaho: 'アイダホ州',
  Illinois: 'イリノイ州',
  Indiana: 'インディアナ州',
  Iowa: 'アイオワ州',
  Kansas: 'カンザス州',
  Kentucky: 'ケンタッキー州',
  Louisiana: 'ルイジアナ州',
  Maine: 'メイン州',
  Maryland: 'メリーランド州',
  Massachusetts: 'マサチューセッツ州',
  Michigan: 'ミシガン州',
  Minnesota: 'ミネソタ州',
  Montana: 'モンタナ州',
  Nebraska: 'ネブラスカ州',
  Nevada: 'ネバダ州',
  'New Jersey': 'ニュージャージー州',
  'New Mexico': 'ニューメキシコ州',
  'New York': 'ニューヨーク州',
  'North Dakota': 'ノースダコタ州',
  Ohio: 'オハイオ州',
  Oklahoma: 'オクラホマ州',
  Oregon: 'オレゴン州',
  Pennsylvania: 'ペンシルベニア州',
  'South Dakota': 'サウスダコタ州',
  Texas: 'テキサス州',
  Utah: 'ユタ州',
  Virginia: 'バージニア州',
  Washington: 'ワシントン州',
  'West Virginia': 'ウェストバージニア州',
  Wyoming: 'ワイオミング州',
};

export function formatRegion(region: string, locale: Locale): string {
  if (locale === 'ja') {
    return JA_REGION_NAMES[region] ?? region;
  }
  return region;
}

export function formatVenueLocation(
  region: string,
  countryLabel: string,
  locale: Locale,
): string {
  if (locale === 'ja') {
    return `${formatRegion(region, locale)}、${countryLabel}`;
  }
  return `${region}, ${countryLabel}`;
}
