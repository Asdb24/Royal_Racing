import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ActiveResaleStatus, OrderPageData } from '@/app/[locale]/orders/[code]/order-page-data';
import { loadMessages } from '@/i18n/messages';
import { OrderTicketCard } from './order-ticket-card';

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
  useRouter: () => ({ refresh: () => undefined }),
}));

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;
const code = 'T23456789ABC';

async function renderCard(resaleStatus: ActiveResaleStatus | null): Promise<string> {
  const item = {
    orderItemId: 7, raceDayId: 1, onDate: '2027-10-02', standCode: 'main', standKind: 'reserved', row: 'A', number: 1,
    ticketCode: code, ticketStatus: 'valid', isTransferredOut: false, hasPendingTransfer: false,
  };
  const data = {
    order: {
      code: 'RR23456789', packageId: null, items: [item],
      raceDay: { venueNameEn: 'Tokyo Racecourse', venueNameJa: null, venueTimezone: 'Asia/Tokyo', venueDirection: 'left' },
    },
    raceNameEn: 'Tokyo Autumn Stakes', raceNameJa: null, venueSlug: 'tokyo', venueSurface: ['turf'], venueDirection: 'left',
    ticketQrUrls: resaleStatus ? {} : { [code]: 'data:image/png;base64,AAAA' },
    ticketTransfersByItemId: {
      7: { ticketId: 1, canTransfer: false, pendingTransfer: null, acceptedTransfer: null, resaleStatus },
    },
  } as unknown as OrderPageData;
  return renderToStaticMarkup(
    createElement(Provider, { locale: 'en', messages: await loadMessages('en'), timeZone: 'Asia/Tokyo' },
      createElement(OrderTicketCard, {
        item: data.order.items[0]!, data, locale: 'en',
        viewerIsDemo: false, viewerEmailVerified: true, onTransferChanged: () => undefined,
      }),
    ),
  );
}

describe('OrderTicketCard', () => {
  it.each([['listed', 'On sale'], ['held', 'Buyer paying']] as const)(
    'explains why a %s ticket has no QR code and where to manage it',
    async (resaleStatus, badge) => {
      const html = await renderCard(resaleStatus);
      expect(html).toContain(badge);
      expect(html).toContain('Code hidden while on sale');
      expect(html).toContain('href="/tickets"');
      expect(html).not.toContain('Valid');
      expect(html).not.toContain('/calendar');
    },
  );

  it('shows the QR code and the calendar link for a ticket that is not on sale', async () => {
    const html = await renderCard(null);
    expect(html).toContain('Valid');
    expect(html).toContain('<img');
    expect(html).toContain('/calendar');
    expect(html).not.toContain('Code hidden while on sale');
  });
});
