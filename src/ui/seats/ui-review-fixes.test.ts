import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { loadMessages } from '@/i18n/messages';
import { SectionSeatsAddOns } from '@/ui/checkout/section-seats-addons';
import { getSeatLabels } from './labels';
import { NoJsSeatForm } from './no-js-seat-form';
import { SeatSummaryPanel } from './seat-summary-panel';
import { TicketsShell } from '@/ui/tickets/tickets-shell';

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

const STAND_BASE = {
  code: 'finish' as const,
  kind: 'reserved' as const,
  name: 'Finish stand',
  description: '180 seats',
  priceMinor: 3000,
  currency: 'JPY' as const,
  covered: true,
  viewLabel: 'Finish line',
  freeCount: 0,
  wheelchairFreeCount: 0,
};

describe('UI review fixes (U-9, U-18)', () => {
  it('U-9: NoJsSeatForm hides form/submit and shows sold-out copy when standing or reserved stand is empty', () => {
    const labels = getSeatLabels('en');
    const reservedEmpty = renderToStaticMarkup(
      createElement(NoJsSeatForm, {
        raceDayId: 1,
        slug: 'tokyo-2027-05-30',
        locale: 'en',
        stands: [STAND_BASE],
        standIdByCode: { finish: 1 },
        activeStand: STAND_BASE,
        seats: [{ id: 1, block: 1, row: 'E', number: 1, type: 'standard', state: 'sold' }],
        labels,
        holdSeatsAction: async () => {},
        holdGeneralAction: async () => {},
        basePath: '/race-days/tokyo-2027-05-30',
      }),
    );
    expect(reservedEmpty).toContain(labels.standPicker.soldOut);
    expect(reservedEmpty).not.toContain('<form');

    const standingEmpty = renderToStaticMarkup(
      createElement(NoJsSeatForm, {
        raceDayId: 1,
        slug: 'tokyo-2027-05-30',
        locale: 'en',
        stands: [{ ...STAND_BASE, code: 'standing', kind: 'general', freeCount: 0 }],
        standIdByCode: { standing: 2 },
        activeStand: { ...STAND_BASE, code: 'standing', kind: 'general', freeCount: 0 },
        seats: [],
        labels,
        holdSeatsAction: async () => {},
        holdGeneralAction: async () => {},
        basePath: '/race-days/tokyo-2027-05-30',
      }),
    );
    expect(standingEmpty).toContain(labels.booking.standingSoldOut);
    expect(standingEmpty).not.toContain('<form');
  });
});

describe('UI review fixes (U-17, U-18)', () => {
  it('U-17: checkout add-on select relies on visible label and uses aria-describedby instead of overriding aria-label', async () => {
    const messages = await loadMessages('en');
    const html = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'UTC' },
        createElement(SectionSeatsAddOns, {
          data: {
            order: {
              id: 1, code: 'RR23456789', status: 'pending', currency: 'JPY', totalMinor: 3000, addOnsMinor: 0, taxRateBps: 1000,
              locale: 'en', billing: null, expiresAt: new Date('2027-01-01T00:10:00Z'), extensions: 0, createdAt: new Date('2027-01-01T00:00:00Z'),
              packageId: null, packageNameEn: null, packageNameJa: null, packageNameVi: null,
              isWaitlistOrder: false,
              raceDay: { id: 1, slug: 'tokyo-2027-05-30', onDate: '2027-05-30', firstRaceAt: new Date('2027-05-30T06:40:00Z'), venueNameEn: 'Tokyo', venueNameJa: '東京', venueTimezone: 'Asia/Tokyo', venueDirection: 'left' },
              items: [{ orderItemId: 1, raceDayId: 1, onDate: '2027-05-30', firstRaceAt: new Date('2027-05-30T06:40:00Z'), seatId: 1, standCode: 'finish', standKind: 'reserved', row: 'E', number: 8, priceMinor: 3000, ticketCode: null, ticketStatus: null, isTransferredOut: false, hasPendingTransfer: false }],
              addOns: [], invoices: [], payments: [], refunds: [],
            },
            raceNameEn: 'Tokyo Yushun', raceNameJa: '東京優駿', raceDayStatus: 'on_sale',
            refundPolicy: { fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 },
            nowIso: '2027-01-01T00:00:00Z', holdMinutes: 10, maxExtensions: 2, gateways: ['simulator'],
            addOnOptions: [{ raceDayAddOnId: 5, raceDayId: 1, onDate: '2027-05-30', kind: 'parking', nameEn: 'Parking pass', nameJa: '駐車券', nameVi: 'Vé đỗ xe', priceMinor: 1000, currency: 'JPY', capacity: 10, remaining: 5, selectedQuantity: 0 }],
            hasDeclinedAttempt: false,
          },
          locale: 'en',
          addOnQty: { '5': 0 },
          onChangeQty: () => {},
        }),
      ),
    );
    expect(html).toContain('aria-describedby="addon-5-meta"');
    expect(html).not.toContain('aria-label="Quantity for');
  });

  it('U-18: SeatSummaryPanel and TicketsShell keep status/alert live regions mounted even when empty', async () => {
    const labels = getSeatLabels('en');
    const summaryHtml = renderToStaticMarkup(
      createElement(SeatSummaryPanel, {
        selectedSeats: [], priceMinor: 3000, currency: 'JPY', maxSeats: 6, holdMinutes: 10,
        locale: 'en', labels: labels.booking, submitting: false, errorMessage: null, statusMessage: null,
        viewerState: 'verified', verifyHref: '/verify', onRemoveSeat: () => {}, onHold: () => {},
      }),
    );
    expect(summaryHtml).toContain('role="alert"');
    expect(summaryHtml).toContain('role="status"');

    const messages = await loadMessages('en');
    const ticketsHtml = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'UTC' },
        createElement(TicketsShell, { tickets: [], nowIso: '2027-01-01T00:00:00Z', locale: 'en' }),
      ),
    );
    const statusRegions = [...ticketsHtml.matchAll(/<div\b[^>]*role="status"[^>]*>/g)].map((m) => m[0]);
    expect(statusRegions.some((tag) => /tabindex="-1"/i.test(tag) && tag.includes('aria-live="polite"'))).toBe(true);
    expect(statusRegions.some((tag) => !/tabindex="-1"/i.test(tag) && tag.includes('aria-live="polite"'))).toBe(true);
  });
});
