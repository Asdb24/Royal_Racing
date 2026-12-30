import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import type { OrderPageData } from '@/app/[locale]/orders/[code]/order-page-data';
import { loadMessages } from '@/i18n/messages';
import { OrderDocuments } from './order-documents';
import { OrderStatusView } from './order-status-view';

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));
vi.mock('next/image', () => ({ default: (props: Record<string, unknown>) => createElement('img', props) }));

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

const LONG_JPY_ORDER = {
  order: {
    id: 1, code: 'RRJPY9999', status: 'paid', currency: 'JPY', totalMinor: 1234567, taxRateBps: 1000,
    raceDay: { id: 1, slug: 'tokyo-2027-05-30', onDate: '2027-05-30', firstRaceAt: new Date('2027-05-30T06:40:00Z'), venueNameEn: 'Tokyo Racecourse', venueNameJa: '東京競馬場', venueTimezone: 'Asia/Tokyo' },
    items: [{ orderItemId: 1, seatId: 1, standCode: 'main', standKind: 'reserved', row: 'A', number: 1, priceMinor: 1232567, ticketCode: 'T23456789ABC', ticketStatus: 'valid' }],
    addOns: [{ raceDayAddOnId: 1, kind: 'parking', nameEn: 'Parking', nameJa: 'Royal Racing デモ駐車券', nameVi: 'Gửi xe', quantity: 1, unitMinor: 2000, totalMinor: 2000, cancelledAt: null }],
    invoices: [],
    payments: [{ id: 1, gateway: 'simulator', status: 'succeeded', amountMinor: 1234567, currency: 'JPY', cardBrand: 'Visa', cardLast4: '4242' }],
    refunds: [{ id: 1, reason: 'customer', status: 'succeeded', amountMinor: 1234567 }],
  },
  raceNameEn: 'Tokyo Yushun', raceNameJa: '東京優駿(日本ダービー)', venueSlug: 'tokyo',
  venueSurface: ['turf', 'dirt'], venueDirection: 'left', ticketQrUrls: {}, ticketTransfersByItemId: {}, hasDeclinedLatest: false, isLateOrMismatchRefund: false,
} as unknown as OrderPageData;

describe('Item 7: order page total row alignment and long JPY amounts', () => {
  it('uses a dedicated two-column grid row with nowrap amount and keeps tax note outside the amount cell', async () => {
    const messages = await loadMessages('ja');
    const html = renderToStaticMarkup(
      createElement(Provider, { locale: 'ja', messages, timeZone: 'Asia/Tokyo' },
        createElement(OrderStatusView, { data: LONG_JPY_ORDER, locale: 'ja', returning: false, fromDeclined: false }),
      ),
    );
    expect(html).toContain('data-testid="order-total-amount"');
    expect(html).toMatch(/grid-cols-\[minmax\(0,1fr\)_auto\][^"]*border-t border-ink/);
    expect(html).toMatch(/whitespace-nowrap[^"]*tabular-nums[^>]*>¥1,234,567</);
    expect(html).not.toMatch(/<div class="text-right">[\s\S]*?消費税等/);
    expect(html.match(/data-testid="order-total-amount"[^>]*>([\s\S]*?)<\/span>/)?.[1]).toBe('¥1,234,567');
  });

  it('aligns refund and payment rows with the same two-column grid', async () => {
    const messages = await loadMessages('ja');
    const html = renderToStaticMarkup(
      createElement(Provider, { locale: 'ja', messages, timeZone: 'Asia/Tokyo' },
        createElement(OrderDocuments, { invoices: [], payments: LONG_JPY_ORDER.order.payments, refunds: LONG_JPY_ORDER.order.refunds, currency: 'JPY', locale: 'ja' }),
      ),
    );
    expect(html.match(/grid-cols-\[minmax\(0,1fr\)_auto\]/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(html).toContain('whitespace-nowrap');
  });
});
