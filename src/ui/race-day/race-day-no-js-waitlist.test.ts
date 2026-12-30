import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { loadMessages } from '@/i18n/messages';
import type { RaceDayDetail } from '@/modules/race-days';
import { getSeatLabels } from '@/ui/seats/labels';
import { NoJsSeatForm } from '@/ui/seats/no-js-seat-form';
import { RaceDayStands } from './race-day-stands';

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

const BASE_DAY: RaceDayDetail = {
  id: 10,
  slug: 'tokyo-2027-05-30',
  onDate: '2027-05-30',
  firstRaceAt: new Date('2027-05-30T06:40:00.000Z'),
  timeEstimated: false,
  status: 'on_sale',
  dateStatus: 'confirmed',
  venue: {
    id: 1,
    slug: 'tokyo',
    nameEn: 'Tokyo Racecourse',
    nameJa: '東京競馬場',
    country: 'JP',
    region: 'Tokyo',
    timezone: 'Asia/Tokyo',
    lat: 35.6641,
    lng: 139.4836,
    surface: ['turf'],
    direction: 'left',
    discipline: 'gallop',
    organiser: 'JRA',
    status: 'active',
    circumferenceM: 2083,
  },
  stands: [
    {
      standId: 5,
      code: 'finish',
      kind: 'reserved',
      priceMinor: 5000,
      currency: 'JPY',
      capacity: 120,
      covered: true,
      trackView: 'finish',
    },
  ],
  races: [],
};

describe('RaceDayStands no-JS waitlist guard (C-16)', () => {
  it('hides normal booking checkboxes and renders WaitlistNoJsStandNav when stand has active waitlist', async () => {
    const messages = await loadMessages('en');
    const html = renderToStaticMarkup(
      createElement(
        Provider,
        { locale: 'en', messages, timeZone: 'UTC' },
        createElement(RaceDayStands, {
          day: BASE_DAY,
          saleContext: { now: new Date('2027-05-01T00:00:00.000Z'), availableSeats: 4 },
          initialStandCode: 'finish',
          initialStands: [
            {
              standCode: 'finish',
              free: 4,
              wheelchairFree: 0,
              priceMinor: 5000,
              currency: 'JPY',
              waitlistCount: 3,
              hasWaitlist: true,
            },
          ],
          initialSeats: [{ id: 1, row: 'A', number: 1, block: 1, type: 'standard', state: 'free' }],
          initialServerTime: '2027-05-01T00:00:00.000Z',
          initialSalesStatus: 'on_sale',
          viewerState: 'verified',
        }),
      ),
    );

    expect(html).not.toContain('name="seatId"');
    expect(html).not.toContain('type="checkbox" name="seatId"');
    expect(html).toContain('<noscript>');
    expect(html).toContain('?stand=finish');
  });
});

describe('NoJsSeatForm waitlist guard (C-16)', () => {
  it('returns null when activeStand hasWaitlist and not in winner claim mode', () => {
    const labels = getSeatLabels('en');
    const html = renderToStaticMarkup(
      createElement(NoJsSeatForm, {
        raceDayId: 10,
        slug: 'tokyo-2027-05-30',
        locale: 'en',
        stands: [
          {
            code: 'finish',
            kind: 'reserved',
            name: 'Finish stand',
            description: '120 seats',
            priceMinor: 5000,
            currency: 'JPY',
            covered: true,
            viewLabel: 'Finish',
            freeCount: 4,
            wheelchairFreeCount: 0,
            hasWaitlist: true,
          },
        ],
        standIdByCode: { finish: 5 },
        activeStand: {
          code: 'finish',
          kind: 'reserved',
          name: 'Finish stand',
          description: '120 seats',
          priceMinor: 5000,
          currency: 'JPY',
          covered: true,
          viewLabel: 'Finish',
          freeCount: 4,
          wheelchairFreeCount: 0,
          hasWaitlist: true,
        },
        seats: [{ id: 1, row: 'A', number: 1, block: 1, type: 'standard', state: 'free' }],
        labels,
        holdSeatsAction: async () => {},
        holdGeneralAction: async () => {},
        basePath: '/race-days/tokyo-2027-05-30',
      }),
    );

    expect(html).toBe('');
  });
});
