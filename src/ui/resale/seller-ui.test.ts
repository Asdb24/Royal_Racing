import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import enResale from '../../../messages/en/resale.json';
import jaResale from '../../../messages/ja/resale.json';
import viResale from '../../../messages/vi/resale.json';
import type { EnrichedTicketItem } from '@/app/[locale]/tickets/ticket-page-data';
import { loadMessages } from '@/i18n/messages';
import { CancelTicketPageView } from '@/ui/tickets/cancel-ticket-page-view';
import { SellerAccountResaleView } from './seller-account-section';
import type { AccountResaleListingItem } from './seller-account-data';
import { SellerSellForm } from './seller-sell-form';
import { getResaleBlockReason, getTicketCardResaleNoteKey } from './seller-ticket-eligibility';
import { SellerTicketPanel } from './seller-ticket-panel';

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

function makeTicket(overrides: Partial<EnrichedTicketItem> = {}): EnrichedTicketItem {
  return {
    id: 10, code: 'T23456789ABC', status: 'valid', qrVersion: 1, qrPayload: null,
    orderCode: 'RR23456789', orderStatus: 'paid',
    packageId: null, packageSlug: null, packageNameEn: null, packageNameJa: null, packageNameVi: null,
    currency: 'USD', priceMinor: 10000, raceDayId: 1, raceDaySlug: 'tokyo-2027-10-02',
    raceDayStatus: 'on_sale', onDate: '2027-10-02', firstRaceAt: new Date('2027-10-02T01:00:00Z'),
    venueNameEn: 'Tokyo Racecourse', venueNameJa: '東京競馬場', venueRegion: 'Tokyo', venueTimezone: 'Asia/Tokyo',
    venueSlug: 'tokyo', venueSurface: ['turf'], venueDirection: 'left', partialBeforeHours: 48,
    raceNameEn: 'Tokyo Autumn Stake', raceNameJa: '東京秋ステークス',
    standCode: 'main', standKind: 'reserved', row: 'A', number: 1, seatLabel: 'A1',
    usedAt: null, cancelledAt: null, qrDataUrl: null,
    isLastValidTicket: true, activeAddOnsMinor: 0,
    refundQuote: { allowed: false, reason: 'ticket_on_resale' },
    invoiceNumbers: [], invoiceLinks: [], isOriginalBuyer: true,
    transferredFromName: null, pendingTransfer: null, canReturn: false,
    activeResaleId: 42, activeResaleStatus: 'listed', activeResaleAskMinor: 8500,
    activeResaleHoldExpiresAt: null,
    salesCloseAt: new Date('2027-10-02T00:00:00Z'), salesCloseMinutes: 60,
    ...overrides,
  };
}

function makeAccountListing(overrides: Partial<AccountResaleListingItem> = {}): AccountResaleListingItem {
  return {
    id: 42, ticketCode: 'T23456789ABC', raceDayId: 1, raceDaySlug: 'tokyo-2027-10-02',
    onDate: '2027-10-02', venueNameEn: 'Tokyo Racecourse', venueNameJa: '東京競馬場',
    venueTimezone: 'Asia/Tokyo', venueDirection: 'left',
    raceNameEn: 'Tokyo Autumn Stake', raceNameJa: '東京秋ステークス',
    standCode: 'main', seatLabel: 'A1', sellerOrderCode: 'RR23456789',
    originalPriceMinor: 10000, askPriceMinor: 8500, currency: 'USD', status: 'listed',
    holdExpiresAt: null, listedAt: new Date('2027-09-20T01:00:00Z'),
    soldAt: null, resolvedAt: null,
    ...overrides,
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

describe('resale.json seller copy rules', () => {
  it('keeps exact key parity across en/ja/vi, removes moved legacy keys, and avoids em/en dashes', () => {
    const enSell = flattenKeys(enResale.resale.sell);
    const jaSell = flattenKeys(jaResale.resale.sell);
    const viSell = flattenKeys(viResale.resale.sell);
    expect(Object.keys(jaSell).sort()).toEqual(Object.keys(enSell).sort());
    expect(Object.keys(viSell).sort()).toEqual(Object.keys(enSell).sort());

    for (const resale of [enResale.resale, jaResale.resale, viResale.resale]) {
      expect(Object.keys(resale)).toEqual(['badge', 'error', 'market', 'sell']);
    }

    for (const [loc, flat] of [['en', enSell], ['ja', jaSell], ['vi', viSell]] as const) {
      for (const [k, v] of Object.entries(flat)) {
        expect(v, `${loc}.resale.sell.${k}`).not.toMatch(/[\u2013\u2014]/);
      }
    }
    expect(enSell['cancelNote.ticketOnResale']).toMatch(/cancelling/i);
    expect(enSell['ruleCancelledDay']).not.toMatch(/canceled/i);
  });
});

describe('seller eligibility helpers', () => {
  const base = {
    isOriginalBuyer: true, isCancelled: false, status: 'valid' as const,
    packageId: null, hasPendingTransfer: false, activeResaleStatus: null,
    blocksLastTicketWithAddOns: false, raceDayStatus: 'on_sale',
    salesCloseAt: new Date('2027-10-02T00:00:00Z'),
    firstRaceAt: new Date('2027-10-02T01:00:00Z'),
    nowMs: Date.parse('2027-09-20T00:00:00Z'), viewerEmailVerified: true,
  };

  it('blocks bundle, received, pending transfer, add-on last ticket, closed sales, and unverified email', () => {
    expect(getResaleBlockReason(base)).toBeNull();
    expect(getResaleBlockReason({ ...base, packageId: 5 })).toBe('bundle');
    expect(getResaleBlockReason({ ...base, isOriginalBuyer: false })).toBe('received');
    expect(getResaleBlockReason({ ...base, hasPendingTransfer: true })).toBe('pendingTransfer');
    expect(getResaleBlockReason({ ...base, blocksLastTicketWithAddOns: true })).toBe('lastTicketWithAddOns');
    expect(getResaleBlockReason({ ...base, viewerEmailVerified: false })).toBe('emailNotVerified');
    expect(getResaleBlockReason({ ...base, nowMs: Date.parse('2027-10-02T00:30:00Z') })).toBe('salesClosed');
    expect(getTicketCardResaleNoteKey({ ...base, status: 'used' })).toBeNull();
    expect(getTicketCardResaleNoteKey({ ...base, isCancelled: true })).toBeNull();
  });
});

describe('seller resale components SSR', () => {
  it.each(['en', 'ja', 'vi'] as const)('renders SellerSellForm in %s with rules and preserved value', async (locale) => {
    const messages = await loadMessages(locale);
    const html = renderToStaticMarkup(
      createElement(Provider, { locale, messages, timeZone: 'Asia/Tokyo' },
        createElement(SellerSellForm, {
          ticketCode: 'T23456789ABC', currency: 'USD', originalPriceMinor: 10000,
          closeTimeLabel: '2027-10-02 09:00', salesCloseMinutes: 60, locale, viewerIsDemo: true,
          initialState: {
            status: 'error', attemptId: 1, errorCode: 'PRICE_ABOVE_ORIGINAL',
            errors: [{ fieldId: 'resale-ask-price-T23456789ABC', fieldLabel: 'Sale price (USD)', message: 'Too high' }],
            fieldErrors: { 'resale-ask-price-T23456789ABC': 'Too high' },
            values: { askPrice: '150.00' },
          },
        }),
      ),
    );
    expect(html).toContain('value="150.00"');
    expect(html).toContain('inputMode="decimal"');
    expect(html).toContain('data-rr-form-error-summary=""');
    expect(html).toContain('aria-invalid="true"');
  });

  it('renders SellerTicketPanel for listed (with sr-only withdraw) and held (without withdraw)', async () => {
    const messages = await loadMessages('en');
    const listedHtml = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'Asia/Tokyo' },
        createElement(SellerTicketPanel, { ticket: makeTicket(), locale: 'en', withdrawAction: () => {}, isWithdrawing: false }),
      ),
    );
    expect(listedHtml).toContain('Take off sale');
    expect(listedHtml).toContain('sr-only"> T23456789ABC</span>');
    expect(listedHtml).not.toContain('aria-label=');
    expect(listedHtml).toContain('will not open the gate');
    expect(listedHtml).toContain('border-l-4');

    const heldHtml = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'Asia/Tokyo' },
        createElement(SellerTicketPanel, {
          ticket: makeTicket({ activeResaleStatus: 'held', activeResaleHoldExpiresAt: new Date('2027-09-20T02:00:00Z') }),
          locale: 'en', withdrawAction: () => {}, isWithdrawing: false,
        }),
      ),
    );
    expect(heldHtml).toContain('A buyer is paying');
    expect(heldHtml).not.toContain('Take off sale');
  });
});

describe('seller account and cancel view SSR', () => {

  it('renders SellerAccountResaleView empty as null and links sold tickets to order detail', async () => {
    const messages = await loadMessages('en');
    const labels = {
      heading: 'Resale listings', intro: 'Intro', onSaleHeading: 'On sale', soldHeading: 'Sold',
      manageOnTickets: 'Manage on My tickets', viewOrderRefund: 'View order and refund',
      generalAdmission: 'General admission',
      listedForLine: (p: string) => `On sale for ${p}.`,
      heldUntilLine: (p: string, t: string) => `On sale for ${p} until ${t}.`,
      soldForLine: (p: string, d: string) => `Sold for ${p} on ${d}.`,
      endedHeading: 'Ended without a sale',
      endedLine: (status: string, p: string, d: string) => `${status} ${p} ${d}`,
    };
    const emptyHtml = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'Asia/Tokyo' },
        createElement(SellerAccountResaleView, { items: [], locale: 'en', labels }),
      ),
    );
    expect(emptyHtml).toBe('');

    const html = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'Asia/Tokyo' },
        createElement(SellerAccountResaleView, {
          items: [
            makeAccountListing({ id: 1, status: 'listed' }),
            makeAccountListing({ id: 2, status: 'sold', sellerOrderCode: 'RR98765432', soldAt: new Date('2027-09-21T03:00:00Z') }),
            makeAccountListing({ id: 3, status: 'withdrawn', resolvedAt: new Date('2027-09-20T16:00:00Z') }),
          ],
          locale: 'en', labels,
        }),
      ),
    );
    expect(html).toContain('href="/tickets"');
    expect(html).toContain('href="/orders/RR98765432"');
    expect(html).not.toContain('aria-label=');
    // 16:00 UTC is already the next day at the racecourse.
    expect(html).toMatch(/Ended without a sale.*withdrawn [^<]*85[^<]*21/);
  });

  it('renders actionable resale and add-on messages on CancelTicketPageView', async () => {
    const messages = await loadMessages('en');
    const onResaleHtml = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'Asia/Tokyo' },
        createElement(CancelTicketPageView, {
          ticket: makeTicket({ refundQuote: { allowed: false, reason: 'ticket_on_resale' } }),
          locale: 'en', amountChanged: false, errorCode: 'TICKET_ON_RESALE', formAction: async () => {},
        }),
      ),
    );
    expect(onResaleHtml).toContain('Withdraw your resale listing before cancelling this ticket.');

    const addOnHtml = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'Asia/Tokyo' },
        createElement(CancelTicketPageView, {
          ticket: makeTicket({ activeResaleStatus: null, refundQuote: { allowed: false, reason: 'last_ticket_with_add_ons' } }),
          locale: 'en', amountChanged: false, errorCode: 'LAST_TICKET_WITH_ADD_ONS', formAction: async () => {},
        }),
      ),
    );
    expect(addOnHtml).toContain('Cannot cancel this ticket while active add-ons depend on it.');
  });
});
