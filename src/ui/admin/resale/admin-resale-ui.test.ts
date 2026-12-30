import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import enAdmin from '../../../../messages/en/admin.json';
import jaAdmin from '../../../../messages/ja/admin.json';
import viAdmin from '../../../../messages/vi/admin.json';
import { loadMessages } from '@/i18n/messages';
import type { AdminOrderDetail, AuditLogItem } from '@/modules/admin';
import type { AdminResaleListing } from '@/modules/resale';
import { AuditList } from '../audit-list';
import { OrderTicketsSection } from '../order-detail-sections';
import { OrderRefundForm } from '../order-refund-form';
import { AdminResaleCancelForm } from './admin-resale-cancel-form';
import { AdminResaleList } from './admin-resale-list';

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

function makeListing(overrides: Partial<AdminResaleListing> = {}): AdminResaleListing {
  return {
    id: 7, raceDayId: 1, raceDaySlug: 'tokyo-2027-10-02', onDate: '2027-10-02',
    standCode: 'main', seatLabel: 'A1', sellerOrderCode: 'RR23456789',
    sellerEmail: 'seller@example.com', buyerOrderCode: null,
    originalPriceMinor: 5000, askPriceMinor: 4000, currency: 'JPY',
    status: 'listed', isDemo: false, demoProtected: false,
    listedAt: new Date('2027-09-20T01:00:00Z'),
    holdExpiresAt: null, soldAt: null, resolvedAt: null,
    ...overrides,
  };
}

function makeOrderDetail(activeResaleListingCount: number): AdminOrderDetail {
  return {
    id: 1, code: 'RR23456789', status: 'paid', currency: 'JPY', totalMinor: 5000,
    addOnsMinor: 0, taxRateBps: 1000, locale: 'en',
    expiresAt: new Date('2027-09-20T01:10:00Z'), extensions: 0,
    createdAt: new Date('2027-09-20T01:00:00Z'),
    buyer: { id: 'u1', name: 'Seller', email: 'seller@example.com' },
    raceDay: {
      id: 1, slug: 'tokyo-2027-10-02', onDate: '2027-10-02',
      firstRaceAt: new Date('2027-10-02T01:00:00Z'), status: 'on_sale',
      venueNameEn: 'Tokyo Racecourse', venueNameJa: '東京競馬場', venueTimezone: 'Asia/Tokyo',
    },
    tickets: [{
      id: 10, code: 'T23456789ABC', status: 'valid', holderId: 'u1', holderName: 'Seller',
      latestTransferStatus: null, standCode: 'main', standKind: 'reserved',
      row: 'A', number: 1, priceMinor: 5000, usedAt: null, cancelledAt: null,
      createdAt: new Date('2027-09-20T01:00:00Z'),
      admittedGate: null, admittedAt: null, admittedStaffName: null,
    }],
    addOns: [], payments: [], refunds: [], invoices: [], checkIns: [], timeline: [],
    refundPreview: {
      canRefund: true, alreadyRefunded: false, amountMinor: 5000, currency: 'JPY',
      validTicketCount: 1, usedTicketCount: 0, activeAddOnCount: 0,
      activeResaleListingCount, includesAddOns: false,
    },
  };
}

function flattenKeys(obj: unknown, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof obj === 'string') return { [prefix]: obj };
  if (typeof obj === 'object' && obj !== null && !Array.isArray(obj)) {
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      Object.assign(out, flattenKeys(v, prefix ? `${prefix}.${k}` : k));
    }
  }
  return out;
}

describe('admin.resale message parity', () => {
  it('has identical keys and zero em/en dashes across en/ja/vi', () => {
    const en = flattenKeys(enAdmin.admin.resale);
    const ja = flattenKeys(jaAdmin.admin.resale);
    const vi = flattenKeys(viAdmin.admin.resale);
    expect(Object.keys(ja).sort()).toEqual(Object.keys(en).sort());
    expect(Object.keys(vi).sort()).toEqual(Object.keys(en).sort());
    for (const [loc, flat] of [['en', en], ['ja', ja], ['vi', vi]] as const) {
      for (const [k, v] of Object.entries(flat)) {
        expect(v, `${loc}.admin.resale.${k}`).not.toMatch(/[\u2013\u2014]/);
      }
    }
  });
});

describe('admin resale UI components SSR', () => {
  it('renders AdminResaleList with cancel link for normal admin and masked explanation for demoProtected', async () => {
    const messages = await loadMessages('en');
    const html = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'Asia/Tokyo' },
        createElement(AdminResaleList, {
          items: [
            makeListing({ id: 7, status: 'listed', demoProtected: false }),
            makeListing({ id: 8, status: 'held', sellerEmail: 's***@example.com', buyerOrderCode: 'RR98765432', demoProtected: true }),
          ],
        }),
      ),
    );
    expect(html).toContain('href="/admin/resale/7/cancel"');
    expect(html).toContain('aria-label="Cancel listing #7"');
    expect(html).not.toContain('href="/admin/resale/8/cancel"');
    expect(html).toContain('Real customer listing. Cancelling is turned off in demo mode.');
    expect(html).toContain('href="/admin/orders/RR98765432"');
  });

  it('renders AdminResaleCancelForm with required note field and error summary', async () => {
    const messages = await loadMessages('en');
    const html = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'Asia/Tokyo' },
        createElement(AdminResaleCancelForm, { listingId: 7, sellerOrderCode: 'RR23456789' }),
      ),
    );
    expect(html).toContain('id="admin-resale-cancel-note"');
    expect(html).toContain('data-rr-form-error-summary=""');
    expect(html).toContain('href="/admin/resale"');
  });

  it('renders resale warning on OrderRefundForm and active resale line on OrderTicketsSection', async () => {
    const messages = await loadMessages('en');
    const order = makeOrderDetail(1);
    const refundHtml = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'Asia/Tokyo' },
        createElement(OrderRefundForm, { order }),
      ),
    );
    expect(refundHtml).toContain('Tickets on this order are listed for resale');
    expect(refundHtml).toContain('href="/admin/resale"');

    const map = new Map<number, { status: 'listed' | 'held'; askPriceMinor: number }>([
      [10, { status: 'held', askPriceMinor: 4000 }],
    ]);
    const ticketsHtml = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'Asia/Tokyo' },
        createElement(OrderTicketsSection, { order, activeResaleByTicketId: map }),
      ),
    );
    expect(ticketsHtml).toContain('On resale, buyer paying');
  });
});

describe('admin audit resale localization', () => {

  it.each(['en', 'ja', 'vi'] as const)('localizes resale_listing.cancel in AuditList (%s)', async (locale) => {
    const messages = await loadMessages(locale);
    const items: AuditLogItem[] = [{
      id: 99, actorId: 'adm1', actorName: 'Admin', action: 'resale_listing.cancel',
      entity: 'resale_listing', entityId: '7',
      before: { status: 'listed' }, after: { status: 'cancelled_by_system', note: 'Duplicate check' },
      createdAt: new Date('2027-09-20T05:00:00Z'),
    }];
    const html = renderToStaticMarkup(
      createElement(Provider, { locale, messages, timeZone: 'Asia/Tokyo' },
        createElement(AuditList, { items }),
      ),
    );
    expect(html).not.toContain('resale_listing.cancel');
    expect(html).not.toContain(': listed');
    expect(html).not.toContain(': cancelled_by_system');
  });
});
