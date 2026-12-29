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
import { formatViewerTimeWithZone } from './timezone-display';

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
