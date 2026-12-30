import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { loadMessages } from '@/i18n/messages';
import { SeasonRaceDayRow } from '@/ui/season/season-race-day-row';
import type { GroupedRaceDay } from '@/ui/season/group-races';
import { formatStart } from './dates';
import {
  formatVenueAndViewerClock,
  formatVenueAndViewerDateTime,
  formatViewerTimeLabel,
  formatViewerTimeWithZone,
} from './timezone-display';

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

const SAMPLE_DAY = {
  raceDaySlug: 'tokyo-2027-05-30', venueSlug: 'tokyo', venueNameEn: 'Tokyo Racecourse',
  venueNameJa: '東京競馬場', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
  onDate: '2027-05-30', status: 'on_sale', allTentative: false,
  races: [{
    season: 2027, slug: 'tokyo-yushun', nameEn: 'Tokyo Yushun', nameJa: '東京優駿(日本ダービー)',
    surface: 'turf', distanceM: 2400, grade: 'G1', localGrade: null, obstacle: false,
    pendingGrade: null, discipline: 'gallop', dateStatus: 'confirmed',
    startsAt: new Date('2027-05-30T06:40:00Z'),
  }],
} as unknown as GroupedRaceDay;

describe('Item 8: explicit viewer timezone labels and US DST handling', () => {
  it('appends EST/EDT for en (America/New_York) across DST transitions and keeps ja/vi clean', () => {
    const winter = new Date('2027-01-15T18:00:00Z');
    const summer = new Date('2027-05-30T06:40:00Z');
    const springBefore = new Date('2027-03-14T06:30:00Z');
    const springAfter = new Date('2027-03-14T07:30:00Z');
    const fallBackEdt = new Date('2027-11-07T05:30:00Z');
    const fallBackEst = new Date('2027-11-07T06:30:00Z');

    expect(formatViewerTimeWithZone(winter, 'en', formatStart(winter, 'Asia/Tokyo', 'en').viewer!)).toContain('EST');
    expect(formatViewerTimeWithZone(summer, 'en', formatStart(summer, 'Asia/Tokyo', 'en').viewer!)).toContain('EDT');
    expect(formatViewerTimeWithZone(springBefore, 'en', formatStart(springBefore, 'Asia/Tokyo', 'en').viewer!)).toContain('EST');
    expect(formatViewerTimeWithZone(springAfter, 'en', formatStart(springAfter, 'Asia/Tokyo', 'en').viewer!)).toContain('EDT');
    expect(formatViewerTimeWithZone(fallBackEdt, 'en', formatStart(fallBackEdt, 'Asia/Tokyo', 'en').viewer!)).toContain('EDT');
    expect(formatViewerTimeWithZone(fallBackEst, 'en', formatStart(fallBackEst, 'Asia/Tokyo', 'en').viewer!)).toContain('EST');
    expect(formatViewerTimeWithZone(summer, 'ja', formatStart(summer, 'America/New_York', 'ja').viewer!)).not.toMatch(/EST|EDT/);
    expect(formatViewerTimeWithZone(summer, 'vi', formatStart(summer, 'America/New_York', 'vi').viewer!)).not.toMatch(/EST|EDT/);
  });

  it('contains no "Your time", "Yours:", "Giờ của bạn", or bare "日本：" labels in messages', () => {
    for (const locale of ['en', 'ja', 'vi'] as const) {
      const dir = path.resolve(process.cwd(), 'messages', locale);
      for (const file of readdirSync(dir)) {
        const content = readFileSync(path.join(dir, file), 'utf8');
        expect(content, `${locale}/${file}`).not.toMatch(/Your time|Yours:|Giờ của bạn|あなたの時間|"日本：/);
      }
    }
  });

  it('labels viewer time explicitly on SeasonRaceDayRow instead of bare parentheses', async () => {
    const messages = await loadMessages('en');
    const html = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'America/New_York' },
        createElement(SeasonRaceDayRow, { day: SAMPLE_DAY, shouldTransitionCourse: false, now: new Date('2027-01-01T00:00:00Z') }),
      ),
    );
    expect(html).toContain('New York time');
    expect(html).toContain('EDT');
  });
});

describe('formatVenueAndViewerClock and formatVenueAndViewerDateTime', () => {
  it('returns null viewerTime when venue and viewer date/time match', () => {
    const tokyo = new Date('2027-05-30T06:40:00Z');
    const ny = new Date('2027-06-05T22:40:00Z');
    expect(formatVenueAndViewerClock(tokyo, 'Asia/Tokyo', 'ja')).toEqual({
      venueTime: '15:40 JST',
      viewerTime: null,
    });
    expect(formatVenueAndViewerClock(ny, 'America/New_York', 'en')).toEqual({
      venueTime: '18:40 EDT',
      viewerTime: null,
    });
  });

  it('shows venue time first and viewer time when zones differ on the same day', () => {
    const tokyo = new Date('2027-05-30T06:40:00Z');
    expect(formatVenueAndViewerClock(tokyo, 'Asia/Tokyo', 'en')).toEqual({
      venueTime: '15:40 JST',
      viewerTime: '02:40 EDT',
    });
    expect(formatVenueAndViewerClock(tokyo, 'Asia/Tokyo', 'vi')).toEqual({
      venueTime: '15:40 JST',
      viewerTime: '13:40',
    });
    expect(formatVenueAndViewerDateTime(tokyo, 'Asia/Tokyo', 'en')).toBe(
      'May 30, 2027, 15:40 JST · New York time: 02:40 EDT',
    );
    expect(formatVenueAndViewerDateTime(tokyo, 'Asia/Tokyo', 'vi')).toBe(
      '30/05/2027, 15:40 JST · Giờ Việt Nam: 13:40',
    );
    expect(formatVenueAndViewerDateTime(tokyo, 'Asia/Tokyo', 'ja')).toBe(
      '2027年5月30日 15:40 JST',
    );
  });

  it('includes viewer short date when crossing midnight and uses no em-dash or en-dash', () => {
    const tokyoMidnight = new Date('2027-05-30T15:15:00Z');
    expect(formatVenueAndViewerClock(tokyoMidnight, 'Asia/Tokyo', 'en')).toEqual({
      venueTime: '00:15 JST',
      viewerTime: '11:15, May 30 EDT',
    });
    const usMorningToJaNextDay = new Date('2027-05-30T15:15:00Z');
    expect(formatVenueAndViewerClock(usMorningToJaNextDay, 'America/New_York', 'ja')).toEqual({
      venueTime: '11:15 EDT',
      viewerTime: '00:15, 5/31',
    });
    const formatted = formatVenueAndViewerDateTime(usMorningToJaNextDay, 'America/New_York', 'ja');
    expect(formatted).toBe('2027年5月30日 11:15 EDT · 日本時間：00:15, 5/31');
    expect(formatted).not.toMatch(/[—–]/);
    expect(formatViewerTimeLabel('en', '02:40 EDT')).toBe('New York time: 02:40 EDT');
    expect(formatViewerTimeLabel('ja', '07:57')).toBe('日本時間：07:57');
    expect(formatViewerTimeLabel('vi', '13:40')).toBe('Giờ Việt Nam: 13:40');
  });
});
