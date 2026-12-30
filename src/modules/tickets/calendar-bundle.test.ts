import { describe, expect, it } from 'vitest';
import { bundleCalendar } from './calendar';

describe('bundleCalendar', () => {
  it('outputs one VEVENT per race day with unique UIDs and proper folding', () => {
    const ics = bundleCalendar(
      {
        orderCode: 'RR23456789',
        events: [
          {
            code: 'T23456789AAA',
            raceName: { en: 'Yushun Himba (Oaks)', ja: '優駿牝馬（オークス）', vi: 'Yushun Himba (Oaks)' },
            venueName: { en: 'Tokyo Racecourse', ja: '東京競馬場', vi: 'Trường đua Tokyo' },
            venueRegion: 'Tokyo',
            venueTimezone: 'Asia/Tokyo',
            standName: { en: 'Finish Stand', ja: 'ゴール前スタンド', vi: 'Khán đài đích' },
            seatLabel: 'Row A Seat 1',
            startsAt: new Date('2027-05-23T01:00:00Z'),
          },
          {
            code: 'T23456789BBB',
            raceName: { en: 'Tokyo Yushun (Japanese Derby)', ja: '東京優駿（日本ダービー）', vi: 'Tokyo Yushun (Derby Nhật Bản)' },
            venueName: { en: 'Tokyo Racecourse', ja: '東京競馬場', vi: 'Trường đua Tokyo' },
            venueRegion: 'Tokyo',
            venueTimezone: 'Asia/Tokyo',
            standName: { en: 'Finish Stand', ja: 'ゴール前スタンド', vi: 'Khán đài đích' },
            seatLabel: 'Row A Seat 1',
            startsAt: new Date('2027-05-30T01:00:00Z'),
          },
        ],
      },
      'ja',
    );

    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics.trimEnd().endsWith('END:VCALENDAR')).toBe(true);
    const eventCount = (ics.match(/BEGIN:VEVENT/g) ?? []).length;
    expect(eventCount).toBe(2);
    expect(ics).toContain('UID:ticket-T23456789AAA@royal-racing.example');
    expect(ics).toContain('UID:ticket-T23456789BBB@royal-racing.example');
    for (const line of ics.split('\r\n')) {
      expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75);
    }
  });
});
