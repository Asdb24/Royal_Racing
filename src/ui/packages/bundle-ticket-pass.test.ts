import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import type { EnrichedTicketItem } from '@/app/[locale]/tickets/ticket-page-data';
import { loadMessages } from '@/i18n/messages';
import { TicketPass } from '@/ui/tickets/ticket-pass';

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));
vi.mock('next/image', () => ({ default: (props: Record<string, unknown>) => createElement('img', props) }));

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

function makeTicket(overrides: Partial<EnrichedTicketItem> = {}): EnrichedTicketItem {
  return {
    id: 1,
    code: 'T23456789ABC',
    orderCode: 'RRTEST2345',
    orderStatus: 'paid',
    raceDayId: 1,
    raceDaySlug: 'tokyo-2027-06-05',
    raceDayStatus: 'on_sale',
    onDate: '2027-06-05',
    firstRaceAt: new Date('2027-06-05T06:40:00Z'),
    venueNameEn: 'Tokyo Racecourse',
    venueNameJa: '東京競馬場',
    venueRegion: 'Tokyo',
    venueTimezone: 'Asia/Tokyo',
    venueSlug: 'tokyo',
    venueSurface: ['turf'],
    venueDirection: 'left',
    raceNameEn: 'Spring Stakes',
    raceNameJa: 'スプリングステークス',
    standCode: 'main',
    standKind: 'reserved',
    row: 'A',
    number: 1,
    seatLabel: 'A1',
    priceMinor: 8500,
    currency: 'JPY',
    status: 'valid',
    usedAt: null,
    cancelledAt: null,
    qrVersion: 1,
    qrPayload: 'payload',
    qrDataUrl: 'data:image/png;base64,AAAA',
    invoiceNumbers: ['RR-2027-000001'],
    invoiceLinks: [{ number: 'RR-2027-000001', kind: 'invoice' }],
    partialBeforeHours: 48,
    isLastValidTicket: false,
    activeAddOnsMinor: 0,
    isOriginalBuyer: true,
    transferredFromName: null,
    pendingTransfer: null,
    canReturn: false,
    packageId: 99,
    packageSlug: 'spring-bundle',
    packageNameEn: 'Spring Double Pass',
    packageNameJa: '春の2日間パック',
    packageNameVi: 'Gói mùa xuân',
    refundQuote: { allowed: false, reason: 'bundle_cancel_whole' },
    ...overrides,
  };
}

describe('bundle ticket pass restrictions', () => {
  it('hides Send this ticket and single-ticket cancel on bundle tickets and shows whole-bundle link', async () => {
    const messages = await loadMessages('en');
    const html = renderToStaticMarkup(
      createElement(
        Provider,
        { locale: 'en', messages, timeZone: 'Asia/Tokyo' },
        createElement(TicketPass, {
          ticket: makeTicket(),
          locale: 'en',
          justCancelled: false,
          onCancelled: vi.fn(),
        }),
      ),
    );
    expect(html).not.toContain('Send this ticket');
    expect(html).not.toContain('/tickets/T23456789ABC/cancel');
    expect(html).toContain('Bundle tickets cannot be sent or cancelled individually.');
    expect(html).toContain('/tickets/bundle/RRTEST2345/cancel');
    expect(html).toContain('Cancel entire bundle');
    expect(html).not.toContain('48 hours');
  });

  it('still allows Send this ticket on a regular non-bundle ticket', async () => {
    const messages = await loadMessages('en');
    const html = renderToStaticMarkup(
      createElement(
        Provider,
        { locale: 'en', messages, timeZone: 'Asia/Tokyo' },
        createElement(TicketPass, {
          ticket: makeTicket({
            packageId: null,
            packageSlug: null,
            packageNameEn: null,
            packageNameJa: null,
            packageNameVi: null,
            refundQuote: { allowed: true, bps: 10000, amountMinor: 8500 },
          }),
          locale: 'en',
          justCancelled: false,
          onCancelled: vi.fn(),
        }),
      ),
    );
    expect(html).toContain('Send this ticket');
    expect(html).not.toContain('Bundle tickets cannot be sent or cancelled individually.');
  });
});
