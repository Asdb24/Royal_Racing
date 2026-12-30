import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import type { OrderPageData } from '@/app/[locale]/orders/[code]/order-page-data';
import type { EnrichedTicketItem } from '@/app/[locale]/tickets/ticket-page-data';
import { loadMessages } from '@/i18n/messages';
import { OrderTicketReveal } from '@/ui/orders/order-ticket-reveal';
import { TicketPass } from './ticket-pass';

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));

vi.mock('next/image', () => ({
  default: (props: Record<string, unknown>) => createElement('img', props),
}));

function makeChurchillTicket(): EnrichedTicketItem {
  return {
    id: 1,
    code: 'T23456789ABC',
    status: 'valid',
    orderId: 1,
    orderCode: 'RRTEST0001',
    raceDayId: 1,
    raceDaySlug: 'churchill-downs-2027-05-01',
    raceDayStatus: 'on_sale',
    onDate: '2027-05-01',
    firstRaceAt: new Date('2027-05-01T14:30:00Z'),
    raceNameEn: 'Kentucky Derby',
    raceNameJa: 'ケンタッキーダービー',
    venueNameEn: 'Churchill Downs',
    venueNameJa: 'チャーチルダウンズ競馬場',
    venueSlug: 'churchill-downs',
    venueRegion: 'Kentucky',
    venueTimezone: 'America/Kentucky/Louisville',
    venueSurface: ['dirt', 'turf'],
    venueDirection: 'left',
    standCode: 'main',
    standKind: 'reserved',
    seatLabel: 'E9',
    priceMinor: 15000,
    currency: 'USD',
    usedAt: null,
    cancelledAt: null,
    qrVersion: 1,
    qrPayload: 'payload',
    qrDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    invoiceNumbers: [],
    invoiceLinks: [],
    partialBeforeHours: 48,
    refundQuote: { allowed: true, amountMinor: 15000, bps: 10000 },
  } as unknown as EnrichedTicketItem;
}

function makeOrderData(): OrderPageData {
  return {
    order: {
      id: 1,
      code: 'RRTEST0001',
      status: 'paid',
      currency: 'USD',
      totalMinor: 15000,
      taxRateBps: 600,
      raceDay: {
        id: 1,
        slug: 'churchill-downs-2027-05-01',
        onDate: '2027-05-01',
        firstRaceAt: new Date('2027-05-01T14:30:00Z'),
        venueNameEn: 'Churchill Downs',
        venueNameJa: 'チャーチルダウンズ競馬場',
        venueTimezone: 'America/Kentucky/Louisville',
      },
      items: [
        {
          orderItemId: 1,
          seatId: 1,
          standCode: 'main',
          standKind: 'reserved',
          row: 'E',
          number: 9,
          priceMinor: 15000,
          ticketCode: 'T23456789ABC',
          ticketStatus: 'valid',
        },
      ],
      addOns: [],
      invoices: [],
      payments: [],
      refunds: [],
    },
    raceNameEn: 'Kentucky Derby',
    raceNameJa: 'ケンタッキーダービー',
    venueSlug: 'churchill-downs',
    venueSurface: ['dirt', 'turf'],
    venueDirection: 'left',
    ticketQrUrls: {},
    ticketTransfersByItemId: {},
    hasDeclinedLatest: false,
    isLateOrMismatchRefund: false,
  } as unknown as OrderPageData;
}

function assertDirtOuterTurfInner(html: string) {
  const dirtIdx = html.indexOf('var(--rr-track-dirt)');
  const turfIdx = html.indexOf('var(--rr-track-turf)');
  expect(dirtIdx).toBeGreaterThan(-1);
  expect(turfIdx).toBeGreaterThan(-1);
  expect(dirtIdx).toBeLessThan(turfIdx);
}

describe('Item 12: Course surfaceOrder on TicketPass and OrderTicketReveal', () => {
  it('draws Churchill Downs dirt outer and turf inner in TicketPass', async () => {
    const messages = await loadMessages('en');
    const html = renderToStaticMarkup(
      createElement(
        Provider,
        { locale: 'en', messages, timeZone: 'America/New_York' },
        createElement(TicketPass, {
          ticket: makeChurchillTicket(),
          locale: 'en',
          justCancelled: false,
          onCancelled: vi.fn(),
        }),
      ),
    );
    assertDirtOuterTurfInner(html);
  });

  it('draws Churchill Downs dirt outer and turf inner in OrderTicketReveal', async () => {
    const messages = await loadMessages('en');
    const html = renderToStaticMarkup(
      createElement(
        Provider,
        { locale: 'en', messages, timeZone: 'America/New_York' },
        createElement(OrderTicketReveal, {
          data: makeOrderData(),
          locale: 'en',
          shouldAnimateOnArrival: false,
        }),
      ),
    );
    assertDirtOuterTurfInner(html);
  });
});
