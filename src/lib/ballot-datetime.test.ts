import { describe, expect, it } from 'vitest';
import {
  formatDateTimeLocalInZone,
  formatRemainingParts,
  parseDateTimeLocalInZone,
} from './ballot-datetime';

describe('ballot-datetime helpers', () => {
  it('formats a Date as YYYY-MM-DDTHH:mm in the requested time zone', () => {
    const utc = new Date('2027-05-01T15:30:00Z');
    expect(formatDateTimeLocalInZone(utc, 'Asia/Tokyo')).toBe('2027-05-02T00:30');
    expect(formatDateTimeLocalInZone(utc, 'America/New_York')).toBe('2027-05-01T11:30');
    expect(formatDateTimeLocalInZone(utc, 'Asia/Ho_Chi_Minh')).toBe('2027-05-01T22:30');
  });

  it('parses YYYY-MM-DDTHH:mm in a zone back to the exact UTC instant (including DST)', () => {
    const tokyo = parseDateTimeLocalInZone('2027-05-02T00:30', 'Asia/Tokyo');
    expect(tokyo?.toISOString()).toBe('2027-05-01T15:30:00.000Z');

    const edt = parseDateTimeLocalInZone('2027-05-01T11:30', 'America/New_York');
    expect(edt?.toISOString()).toBe('2027-05-01T15:30:00.000Z');

    const est = parseDateTimeLocalInZone('2027-01-15T11:30', 'America/New_York');
    expect(est?.toISOString()).toBe('2027-01-15T16:30:00.000Z');
  });

  it('accepts full ISO-8601 timestamps with Z or offset', () => {
    expect(parseDateTimeLocalInZone('2027-05-01T15:30:00Z', 'Asia/Tokyo')?.toISOString()).toBe(
      '2027-05-01T15:30:00.000Z',
    );
    expect(parseDateTimeLocalInZone('2027-05-02T00:30:00+09:00', 'UTC')?.toISOString()).toBe(
      '2027-05-01T15:30:00.000Z',
    );
  });

  it('rejects empty, malformed, and invalid calendar dates', () => {
    expect(parseDateTimeLocalInZone('', 'UTC')).toBeNull();
    expect(parseDateTimeLocalInZone('not-a-date', 'UTC')).toBeNull();
    expect(parseDateTimeLocalInZone('2027-02-30T10:00', 'UTC')).toBeNull();
    expect(parseDateTimeLocalInZone('2027-13-01T10:00', 'UTC')).toBeNull();
    expect(parseDateTimeLocalInZone('2027-05-01T24:00', 'UTC')).toBeNull();
  });

  it('returns null instead of throwing RangeError for invalid time zones', () => {
    expect(parseDateTimeLocalInZone('2027-05-01T12:00', 'Invalid/Zone')).toBeNull();
    expect(parseDateTimeLocalInZone('2027-05-01T12:00', 'Not_A_TZ')).toBeNull();
  });

  it('splits remaining time into days, hours, minutes, and expired state', () => {
    const now = new Date('2027-05-01T12:00:00Z');
    expect(formatRemainingParts(new Date('2027-05-03T14:35:00Z'), now)).toEqual({
      days: 2,
      hours: 2,
      minutes: 35,
      expired: false,
    });
    expect(formatRemainingParts(new Date('2027-05-01T12:00:20Z'), now)).toEqual({
      days: 0,
      hours: 0,
      minutes: 1,
      expired: false,
    });
    expect(formatRemainingParts(new Date('2027-05-01T11:59:59Z'), now)).toEqual({
      days: 0,
      hours: 0,
      minutes: 0,
      expired: true,
    });
  });
});
