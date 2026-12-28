import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays, raceDayStands, seats, stands, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { loadMessages } from '@/i18n/messages';
import { RaceStage } from '@/ui/race';
import type { StageDayView } from '@/ui/home/home-types';
import { loadCanSellBySlug } from './home-can-sell';

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

function makeStageDay(overrides: Partial<StageDayView>): StageDayView {
  return {
    raceSlug: 'r1', raceDaySlug: 'day-1', raceNameEn: 'Open Day', raceNameJa: null,
    displayRaceName: 'Open Day', racePrimaryLang: 'en', venueSlug: 'tokyo',
    venueNameEn: 'Tokyo', venueNameJa: null, displayVenueName: 'Tokyo',
    venuePrimaryLang: 'en', country: 'JP', direction: 'left', surface: 'turf',
    grade: 'G1', localGrade: null, dateText: 'Sunday, May 30, 2027',
    timeLocal: '15:40', timeViewer: null, distanceText: '2,400 m',
    isTentative: false, timeEstimated: false, fromPriceText: 'From ¥5,000',
    stands: [], ...overrides,
  };
}

async function seedTwoDays(db: Db) {
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo-home-test', nameEn: 'Tokyo', nameJa: '東京', country: 'JP',
    organiser: 'JRA', region: 'Tokyo', timezone: 'Asia/Tokyo', lat: 35.6629, lng: 139.4847,
    direction: 'left', surface: ['turf'], status: 'active',
    sourceUrl: 'https://www.jra.go.jp/facilities/race/tokyo/', disciplines: ['gallop'],
  }).returning();
  const [stand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'main', kind: 'reserved', capacity: 1, trackView: 'main',
  }).returning();
  await db.insert(seats).values({ standId: stand!.id, block: 1, row: 'A', number: 1, type: 'standard' });
  const [openDay, closedDay] = await db.insert(raceDays).values([
    { slug: 'open-day-2028-05-30', venueId: venue!.id, onDate: '2028-05-30', firstRaceAt: new Date('2028-05-30T06:00:00Z'), status: 'on_sale', dateStatus: 'confirmed' },
    { slug: 'closed-day-2028-06-06', venueId: venue!.id, onDate: '2028-06-06', firstRaceAt: new Date('2028-06-06T06:00:00Z'), status: 'closed', dateStatus: 'confirmed' },
  ]).returning();
  await db.insert(raceDayStands).values([
    { raceDayId: openDay!.id, standId: stand!.id, venueId: venue!.id, priceMinor: 5000, currency: 'JPY' },
    { raceDayId: closedDay!.id, standId: stand!.id, venueId: venue!.id, priceMinor: 5000, currency: 'JPY' },
  ]);
  return { openDay: openDay!, closedDay: closedDay! };
}

describe('Item 10: Home page per-day canSell in one batched query', () => {
  it('computes canSell independently per race day in a single SQL query', async () => {
    const db = await createTestDb();
    const { openDay, closedDay } = await seedTwoDays(db as Db);
    const executeSpy = vi.spyOn(db, 'execute');
    const result = await loadCanSellBySlug(db as Db, [openDay.slug, closedDay.slug]);
    expect(executeSpy).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ 'open-day-2028-05-30': true, 'closed-day-2028-06-06': false });
  });

  it('uses activeDay.canSell in RaceStage instead of a single shared boolean', async () => {
    const messages = await loadMessages('en');
    const html = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'America/New_York' },
        createElement(RaceStage, {
          days: [
            makeStageDay({ raceDaySlug: 'closed-day', canSell: false }),
            makeStageDay({ raceDaySlug: 'open-day', canSell: true }),
          ],
          runnersByCountry: { US: [], JP: [] },
          canSell: true,
        }),
      ),
    );
    expect(html).toContain(messages.home.seeRaceDay);
    expect(html).not.toContain(messages.home.chooseSeats);
  });
});
