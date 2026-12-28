import { describe, expect, it } from 'vitest';
import { formatTimeZoneDisplay } from './timezone-display';

describe('formatTimeZoneDisplay', () => {
  it('formats US and Japan IANA zones as human-readable names with abbreviations', () => {
    const summer = new Date('2027-05-01T22:57:00Z');
    const winter = new Date('2027-01-15T18:00:00Z');

    expect(formatTimeZoneDisplay(summer, 'America/Kentucky/Louisville', 'en')).toBe('Eastern Time (EDT)');
    expect(formatTimeZoneDisplay(winter, 'America/Kentucky/Louisville', 'en')).toBe('Eastern Time (EST)');
    expect(formatTimeZoneDisplay(summer, 'America/Phoenix', 'en')).toBe('Mountain Standard Time (MST)');
    expect(formatTimeZoneDisplay(summer, 'Asia/Tokyo', 'en')).toBe('Japan Standard Time (JST)');
    expect(formatTimeZoneDisplay(summer, 'America/Kentucky/Louisville', 'ja')).toBe('米国東部時間（EDT）');
    expect(formatTimeZoneDisplay(summer, 'Asia/Tokyo', 'ja')).toBe('日本標準時（JST）');
    expect(formatTimeZoneDisplay(summer, 'America/Kentucky/Louisville', 'vi')).toBe('Giờ miền Đông (EDT)');
    expect(formatTimeZoneDisplay(summer, 'Asia/Tokyo', 'vi')).toBe('Giờ Chuẩn Nhật Bản (JST)');
  });
});
