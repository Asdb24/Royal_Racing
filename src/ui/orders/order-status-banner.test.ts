import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import type { OrderPageData } from '@/app/[locale]/orders/[code]/order-page-data';
import { loadMessages } from '@/i18n/messages';
import type { Locale } from '@/i18n/routing';
import { OrderStatusBanner } from './order-status-banner';

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

type TicketStatus = 'valid' | 'used' | 'cancelled';

async function renderBanner(locale: Locale, status: 'paid' | 'partially_refunded', ticketStatuses: TicketStatus[]) {
  const messages = await loadMessages(locale);
  const data = {
    order: {
      code: 'RR23456789', status, resaleListingId: null, raceDay: { slug: 'tokyo-2027-05-30' },
      items: ticketStatuses.map((ticketStatus, i) => ({ orderItemId: i + 1, ticketStatus })),
    },
    hasDeclinedLatest: false, isLateOrMismatchRefund: false,
  } as unknown as OrderPageData;
  const html = renderToStaticMarkup(
    createElement(Provider, { locale, messages, timeZone: 'Asia/Tokyo' },
      createElement(OrderStatusBanner, { data, locale, returning: false, fromDeclined: false }),
    ),
  );
  return { html, text: messages.orders.statusBody };
}

describe('order banner once every ticket is cancelled', () => {
  it('does not say so for an order whose tickets are not listed', async () => {
    const { html, text } = await renderBanner('en', 'paid', []);
    expect(html).toContain(text.paid);
  });

  it.each([
    ['en', 'paid'], ['ja', 'paid'], ['vi', 'paid'],
    ['en', 'partially_refunded'], ['ja', 'partially_refunded'], ['vi', 'partially_refunded'],
  ] as const)('says so in %s for a %s order and leads back to the race day', async (locale, status) => {
    const { html, text } = await renderBanner(locale, status, ['cancelled', 'cancelled']);
    expect(html).toContain(text.noTicketsLeft);
    expect(html).not.toContain(text[status]);
    expect(html).toContain('href="/race-days/tokyo-2027-05-30"');
    expect(html).not.toContain('href="/tickets"');
  });

  it.each(['valid', 'used'] as const)('still leads to the tickets while one is %s', async (ticketStatus) => {
    const { html, text } = await renderBanner('en', 'partially_refunded', ['cancelled', ticketStatus]);
    expect(html).toContain(text.partially_refunded);
    expect(html).toContain('href="/tickets"');
  });
});
