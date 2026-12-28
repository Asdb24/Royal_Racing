import { describe, expect, it } from 'vitest';
import {
  daysUntilRaceDay,
  formatMonthHeading,
  formatRaceDate,
  formatShortDate,
  formatShortDateRange,
  formatStart,
  formatTimeZoneAbbr,
  sameIsoWeekday,
  viewerTimeZone,
} from './dates';

describe('viewerTimeZone', () => {
  it('maps each site locale to its expected viewer zone', () => {
    expect(viewerTimeZone('en')).toBe('America/New_York');
    expect(viewerTimeZone('ja')).toBe('Asia/Tokyo');
    expect(viewerTimeZone('vi')).toBe('Asia/Ho_Chi_Minh');
  });
});

describe('formatRaceDate', () => {
  it('formats YYYY-MM-DD consistently regardless of host timezone', () => {
    expect(formatRaceDate('2027-05-30', 'en')).toBe('Sunday, May 30, 2027');
    expect(formatRaceDate('2027-05-30', 'ja')).toBe('2027年5月30日(日)');
    expect(formatRaceDate('2027-05-30', 'vi')).toBe('Chủ nhật, 30/05/2027');
    expect(formatRaceDate('2027-05-01', 'en')).toBe('Saturday, May 1, 2027');
    expect(formatRaceDate('2027-12-26', 'vi')).toBe('Chủ nhật, 26/12/2027');
  });

  it('rejects invalid calendar dates', () => {
    expect(() => formatRaceDate('2027-02-30', 'en')).toThrow();
    expect(() => formatRaceDate('30/05/2027', 'vi')).toThrow();
  });
});

describe('formatShortDate', () => {
  it('formats short calendar dates per locale', () => {
    expect(formatShortDate('2027-05-30', 'en')).toBe('May 30, 2027');
    expect(formatShortDate('2027-05-30', 'ja')).toBe('2027年5月30日');
    expect(formatShortDate('2027-05-30', 'vi')).toBe('30/05/2027');
  });
});

describe('formatShortDateRange', () => {
  it('formats single-day, same-month, cross-month, and cross-year ranges per locale', () => {
    expect(formatShortDateRange('2027-05-30', null, 'en')).toBe('May 30, 2027');
    expect(formatShortDateRange('2027-05-30', '2027-05-30', 'vi')).toBe('30/05/2027');
    expect(formatShortDateRange('2027-10-29', '2027-10-30', 'en')).toBe('Oct 29–30, 2027');
    expect(formatShortDateRange('2027-10-29', '2027-10-30', 'ja')).toBe('2027年10月29日〜30日');
    expect(formatShortDateRange('2027-10-29', '2027-10-30', 'vi')).toBe('29–30/10/2027');
    expect(formatShortDateRange('2027-04-30', '2027-05-01', 'en')).toBe('Apr 30 – May 1, 2027');
    expect(formatShortDateRange('2027-04-30', '2027-05-01', 'ja')).toBe('2027年4月30日〜5月1日');
    expect(formatShortDateRange('2027-04-30', '2027-05-01', 'vi')).toBe('30/04–01/05/2027');
    expect(formatShortDateRange('2027-12-31', '2028-01-01', 'en')).toBe('Dec 31, 2027 – Jan 1, 2028');
    expect(formatShortDateRange('2027-12-31', '2028-01-01', 'ja')).toBe('2027年12月31日〜2028年1月1日');
    expect(formatShortDateRange('2027-12-31', '2028-01-01', 'vi')).toBe('31/12/2027–01/01/2028');
  });
});

describe('formatStart', () => {
  it('returns viewer: null when local and viewer wall-clock times match', () => {
    expect(formatStart(new Date('2027-05-30T06:40:00Z'), 'Asia/Tokyo', 'ja')).toEqual({
      local: '15:40',
      viewer: null,
    });
    expect(formatStart(new Date('2027-06-05T22:40:00Z'), 'America/New_York', 'en')).toEqual({
      local: '18:40',
      viewer: null,
    });
  });

  it('formats same-day viewer times in 24-hour clock', () => {
    expect(formatStart(new Date('2027-05-30T06:40:00Z'), 'Asia/Tokyo', 'en')).toEqual({
      local: '15:40',
      viewer: '02:40',
    });
    expect(formatStart(new Date('2027-05-30T06:40:00Z'), 'Asia/Tokyo', 'vi')).toEqual({
      local: '15:40',
      viewer: '13:40',
    });
  });

  it('appends viewer date when crossing midnight forward or backward', () => {
    // 18:57 in Louisville (EDT) is 05:57 next day in Vietnam
    expect(formatStart(new Date('2027-05-01T22:57:00Z'), 'America/Kentucky/Louisville', 'vi')).toEqual({
      local: '18:57',
      viewer: '05:57, 02/05',
    });
    // 18:57 in Louisville (EDT) is 07:57 next day in Japan
    expect(formatStart(new Date('2027-05-01T22:57:00Z'), 'America/Kentucky/Louisville', 'ja')).toEqual({
      local: '18:57',
      viewer: '07:57, 5/2',
    });
    // 10:00 in Tokyo is 21:00 previous day in New York (EDT)
    expect(formatStart(new Date('2027-05-30T01:00:00Z'), 'Asia/Tokyo', 'en')).toEqual({
      local: '10:00',
      viewer: '21:00, May 29',
    });
  });
});

describe('formatStart DST', () => {
  it('handles US Daylight Saving Time (EST vs EDT) transitions accurately', () => {
    // Winter EST (UTC-5): Arima Kinen 15:25 JST (06:25Z) -> 01:25 EST in NY
    expect(formatStart(new Date('2027-12-26T06:25:00Z'), 'Asia/Tokyo', 'en')).toEqual({
      local: '15:25',
      viewer: '01:25',
    });
    // Summer EDT (UTC-4): Tokyo Yushun 15:40 JST (06:40Z) -> 02:40 EDT in NY
    expect(formatStart(new Date('2027-05-30T06:40:00Z'), 'Asia/Tokyo', 'en')).toEqual({
      local: '15:40',
      viewer: '02:40',
    });
    // Spring-forward day 2027-03-14: 06:59Z is 01:59 EST; 07:01Z is 03:01 EDT
    expect(formatStart(new Date('2027-03-14T06:59:00Z'), 'Asia/Tokyo', 'en')).toEqual({
      local: '15:59',
      viewer: '01:59',
    });
    expect(formatStart(new Date('2027-03-14T07:01:00Z'), 'Asia/Tokyo', 'en')).toEqual({
      local: '16:01',
      viewer: '03:01',
    });
    // Fall-back day 2027-11-07: 05:30Z is 01:30 EDT; 06:30Z is 01:30 EST
    expect(formatStart(new Date('2027-11-07T05:30:00Z'), 'Asia/Tokyo', 'en')).toEqual({
      local: '14:30',
      viewer: '01:30',
    });
    expect(formatStart(new Date('2027-11-07T06:30:00Z'), 'Asia/Tokyo', 'en')).toEqual({
      local: '15:30',
      viewer: '01:30',
    });
    // Non-DST America/Phoenix (UTC-7 year-round) vs New York
    expect(formatStart(new Date('2027-01-15T20:00:00Z'), 'America/Phoenix', 'en')).toEqual({
      local: '13:00',
      viewer: '15:00',
    });
    expect(formatStart(new Date('2027-07-15T20:00:00Z'), 'America/Phoenix', 'en')).toEqual({
      local: '13:00',
      viewer: '16:00',
    });
    // Indiana (America/Indiana/Indianapolis observes DST like Eastern Time)
    expect(formatStart(new Date('2027-07-10T15:00:00Z'), 'America/Indiana/Indianapolis', 'en')).toEqual({
      local: '11:00',
      viewer: null,
    });
    expect(formatStart(new Date('2027-07-10T15:00:00Z'), 'America/Indiana/Indianapolis', 'vi')).toEqual({
      local: '11:00',
      viewer: '22:00',
    });
  });
});

describe('formatMonthHeading', () => {
  it('formats YYYY-MM headings across all three locales', () => {
    expect(formatMonthHeading('2027-05', 'en')).toBe('May 2027');
    expect(formatMonthHeading('2027-05', 'ja')).toBe('2027年5月');
    expect(formatMonthHeading('2027-05', 'vi')).toBe('Tháng 5, 2027');
  });
});

describe('daysUntilRaceDay', () => {
  it('computes calendar days in the venue timezone across DST', () => {
    expect(daysUntilRaceDay('2027-03-15', 'America/New_York', new Date('2027-03-14T06:00:00Z'))).toBe(1);
    expect(daysUntilRaceDay('2027-05-01', 'America/Kentucky/Louisville', new Date('2027-05-01T15:00:00Z'))).toBe(0);
    expect(daysUntilRaceDay('2027-05-01', 'America/Kentucky/Louisville', new Date('2027-05-03T15:00:00Z'))).toBe(-2);
    expect(daysUntilRaceDay('2027-05-30', 'Asia/Tokyo', new Date('2027-05-29T16:00:00Z'))).toBe(0);
  });
});

describe('formatTimeZoneAbbr', () => {
  it('returns standard abbreviations reflecting DST state', () => {
    expect(formatTimeZoneAbbr(new Date('2027-01-15T18:00:00Z'), 'America/New_York', 'en')).toBe('EST');
    expect(formatTimeZoneAbbr(new Date('2027-07-15T18:00:00Z'), 'America/New_York', 'en')).toBe('EDT');
    expect(formatTimeZoneAbbr(new Date('2027-05-30T06:40:00Z'), 'Asia/Tokyo', 'en')).toMatch(/JST|GMT\+9/);
  });
});

describe('sameIsoWeekday', () => {
  it('maps race dates to the matching ISO week and weekday in another year', () => {
    expect(sameIsoWeekday('2027-05-01', 2028)).toBe('2028-04-29');
    expect(sameIsoWeekday('2027-12-26', 2028)).toBe('2028-12-24');
  });

  it('falls back to week 52 when the target year has no ISO week 53', () => {
    // 2026-12-31 is Thursday of ISO week 53; 2027 only has 52 ISO weeks.
    expect(sameIsoWeekday('2026-12-31', 2027)).toBe('2027-12-30');
  });
});
