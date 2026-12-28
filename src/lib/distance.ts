import type { Locale } from '@/i18n/routing';
import { formatNumber } from './numbers';

const METERS_PER_FURLONG = 201.168;
const ONE_MILE_METERS = 1609;

const MILE_FRACTIONS: readonly string[] = [
  '',
  '1/16',
  '1/8',
  '3/16',
  '1/4',
  '5/16',
  '3/8',
  '7/16',
  '1/2',
  '9/16',
  '5/8',
  '11/16',
  '3/4',
  '13/16',
  '7/8',
  '15/16',
];

function formatUsImperial(meters: number): string {
  const halfFurlongs = Math.round((meters / METERS_PER_FURLONG) * 2);
  if (meters < ONE_MILE_METERS) {
    const furlongs = halfFurlongs / 2;
    const label = furlongs === 1 ? 'furlong' : 'furlongs';
    return `${Number.isInteger(furlongs) ? furlongs : furlongs.toFixed(1)} ${label}`;
  }

  const wholeMiles = Math.floor(halfFurlongs / 16);
  const remainder = halfFurlongs % 16;
  const fraction = MILE_FRACTIONS[remainder] ?? '';
  const unit = wholeMiles === 1 && remainder === 0 ? 'mile' : 'miles';

  if (!fraction) {
    return `${wholeMiles} ${unit}`;
  }
  return `${wholeMiles} ${fraction} ${unit}`;
}

export function formatDistance(
  meters: number,
  locale: Locale,
  opts?: { country?: 'US' | 'JP' },
): string {
  const metric =
    locale === 'ja'
      ? `${formatNumber(meters, locale)}m`
      : `${formatNumber(meters, locale)} m`;

  if (locale === 'en' && opts?.country === 'US') {
    return `${metric} (${formatUsImperial(meters)})`;
  }
  return metric;
}
