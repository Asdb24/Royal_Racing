import { describe, expect, it } from 'vitest';
import { formatMailDateTime } from './format-datetime';

const ISO_RE = /\d{4}-\d{2}-\d{2}T/;
const LONG_DASH_RE = /[\u2013\u2014\u2015\u2500]/;

describe('formatMailDateTime', () => {
  it('formats matching venue and viewer timezone without parenthetical duplicate', () => {
    // Asia/Tokyo for ja matches viewerTimeZone('ja') === 'Asia/Tokyo'
    const ja = formatMailDateTime('2027-05-30T05:00:00Z', 'Asia/Tokyo', 'ja');
    expect(ja).toContain('2027年5月30日');
    expect(ja).toContain('14:00');
    expect(ja).toContain('JST');
    expect(ja).not.toContain('（');
    expect(ja).not.toMatch(ISO_RE);
    expect(ja).not.toMatch(LONG_DASH_RE);

    // America/New_York for en matches viewerTimeZone('en') === 'America/New_York'
    const en = formatMailDateTime(new Date('2027-05-01T18:30:00Z'), 'America/New_York', 'en');
    expect(en).toContain('May 1, 2027');
    expect(en).toContain('14:30');
    expect(en).toContain('EDT');
    expect(en).not.toContain('(');
    expect(en).not.toMatch(ISO_RE);
    expect(en).not.toMatch(LONG_DASH_RE);
  });

  it('includes viewer timezone in parentheses when venue and viewer differ, including date rollover', () => {
    // 2027-05-30T01:00:00Z -> 10:00 JST May 30 in Tokyo, 21:00 EDT May 29 in New York
    const en = formatMailDateTime('2027-05-30T01:00:00Z', 'Asia/Tokyo', 'en');
    expect(en).toContain('May 30, 2027');
    expect(en).toContain('10:00');
    expect(en).toContain('May 29, 2027');
    expect(en).toContain('21:00');
    expect(en).toContain('EDT');
    expect(en).toMatch(/\(.*May 29, 2027.*EDT\)/);
    expect(en).not.toMatch(ISO_RE);
    expect(en).not.toMatch(LONG_DASH_RE);

    // 2027-05-01T18:30:00Z -> 14:30 EDT May 1 in Louisville, 03:30 JST May 2 in Tokyo
    const ja = formatMailDateTime('2027-05-01T18:30:00Z', 'America/New_York', 'ja');
    expect(ja).toContain('2027年5月1日');
    expect(ja).toContain('14:30');
    expect(ja).toContain('（');
    expect(ja).toContain('2027年5月2日');
    expect(ja).toContain('03:30');
    expect(ja).toContain('JST');
    expect(ja).not.toMatch(ISO_RE);
    expect(ja).not.toMatch(LONG_DASH_RE);

    // vi viewer is Asia/Ho_Chi_Minh (UTC+7): 10:00 JST May 30 -> 08:00 GMT+7 May 30
    const vi = formatMailDateTime('2027-05-30T01:00:00Z', 'Asia/Tokyo', 'vi');
    expect(vi).toContain('30/05/2027');
    expect(vi).toContain('10:00');
    expect(vi).toContain('08:00');
    expect(vi).toContain('(');
    expect(vi).not.toMatch(ISO_RE);
    expect(vi).not.toMatch(LONG_DASH_RE);
  });

  it('falls back safely on invalid input', () => {
    expect(formatMailDateTime('not-a-date', 'Asia/Tokyo', 'en')).toBe('not-a-date');
    expect(formatMailDateTime(new Date(Number.NaN), 'Asia/Tokyo', 'en')).toBe('');
  });
});
