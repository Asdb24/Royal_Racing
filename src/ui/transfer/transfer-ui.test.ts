import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import enTransfer from '../../../messages/en/transfer.json';
import jaTransfer from '../../../messages/ja/transfer.json';
import viTransfer from '../../../messages/vi/transfer.json';
import type { OrderPageData } from '@/app/[locale]/orders/[code]/order-page-data';
import type {
  EnrichedOutgoingTransferItem,
  EnrichedTicketItem,
} from '@/app/[locale]/tickets/ticket-page-data';
import { loadMessages } from '@/i18n/messages';
import { OrderTicketReveal } from '@/ui/orders/order-ticket-reveal';
import { TicketPass } from '@/ui/tickets/ticket-pass';
import { TicketsShell } from '@/ui/tickets/tickets-shell';
import { formatTransferDateTime } from './format-transfer-time';
import { RecallTransferForm } from './recall-transfer-form';
import { ReturnTicketForm } from './return-ticket-form';
import { SendTransferForm } from './send-transfer-form';
import { TransferExpiryProvider } from './transfer-expiry';

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));
vi.mock('next/image', () => ({
  default: (props: Record<string, unknown>) => createElement('img', props),
}));
vi.mock('@/app/[locale]/tickets/transfer-actions', () => ({
  createTransferAction: vi.fn(),
  recallTransferAction: vi.fn(),
  returnTicketAction: vi.fn(),
}));

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

function flatten(obj: unknown, prefix = ''): Record<string, string> {
  if (typeof obj === 'string') return { [prefix]: obj };
  const out: Record<string, string> = {};
  if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
    for (const [k, v] of Object.entries(obj)) {
      Object.assign(out, flatten(v, prefix ? `${prefix}.${k}` : k));
    }
  }
  return out;
}

function makeTicket(overrides: Partial<EnrichedTicketItem> = {}): EnrichedTicketItem {
  return {
    id: 10, code: 'T23456789ABC', status: 'valid', qrVersion: 1, qrPayload: 'RR1.sig',
    orderCode: 'RRTEST0001', orderStatus: 'paid', currency: 'USD', priceMinor: 15000,
    raceDayId: 1, raceDaySlug: 'churchill-downs-2027-05-01', raceDayStatus: 'on_sale',
    onDate: '2027-05-01', firstRaceAt: new Date('2027-05-01T14:30:00Z'),
    venueNameEn: 'Churchill Downs', venueNameJa: 'チャーチルダウンズ競馬場',
    venueRegion: 'Kentucky', venueTimezone: 'America/Kentucky/Louisville',
    venueSlug: 'churchill-downs', venueSurface: ['dirt'], venueDirection: 'left',
    raceNameEn: 'Kentucky Derby', raceNameJa: 'ケンタッキーダービー',
    standCode: 'main', standKind: 'reserved', row: 'E', number: 9, seatLabel: 'E9',
    usedAt: null, cancelledAt: null, isLastValidTicket: true, activeAddOnsMinor: 0,
    partialBeforeHours: 48, qrDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    invoiceNumbers: ['RR-2026-000001'], invoiceLinks: [{ number: 'RR-2026-000001', kind: 'invoice' }],
    refundQuote: { allowed: true, amountMinor: 15000, bps: 10000 },
    isOriginalBuyer: true, transferredFromName: null, pendingTransfer: null, canReturn: false,
    packageId: null, packageSlug: null, packageNameEn: null, packageNameJa: null, packageNameVi: null,
    ...overrides,
  };
}

function makeOutgoing(overrides: Partial<EnrichedOutgoingTransferItem> = {}): EnrichedOutgoingTransferItem {
  return {
    id: 55, ticketId: 99, ticketCodeMasked: 'T•••••••9XYZ', toEmailMasked: 'a***@e***.com',
    status: 'accepted', effectiveStatus: 'accepted',
    expiresAt: new Date('2027-04-20T14:00:00Z'),
    createdAt: new Date('2027-04-18T14:00:00Z'),
    resolvedAt: new Date('2027-04-18T15:00:00Z'),
    recipientDeleted: false, raceDayId: 1, raceDaySlug: 'churchill-downs-2027-05-01',
    onDate: '2027-05-01', firstRaceAt: new Date('2027-05-01T14:30:00Z'),
    venueNameEn: 'Churchill Downs', venueNameJa: 'チャーチルダウンズ競馬場',
    venueTimezone: 'America/Kentucky/Louisville', standCode: 'main', standKind: 'reserved',
    seatLabel: 'B4', raceNameEn: 'Kentucky Derby', raceNameJa: 'ケンタッキーダービー',
    venueDirection: 'left',
    ...overrides,
  };
}

function makeOrderData(overrides: Partial<OrderPageData> = {}): OrderPageData {
  return {
    order: {
      id: 1, code: 'RRTEST0001', status: 'paid', currency: 'USD', totalMinor: 15000,
      packageId: null, packageNameEn: null, packageNameJa: null, packageNameVi: null, isWaitlistOrder: false,
      addOnsMinor: 0, taxRateBps: 600, locale: 'en', billing: null,
      expiresAt: new Date('2027-04-10T10:00:00Z'), extensions: 0,
      createdAt: new Date('2027-04-10T09:50:00Z'),
      raceDay: {
        id: 1, slug: 'churchill-downs-2027-05-01', onDate: '2027-05-01',
        firstRaceAt: new Date('2027-05-01T14:30:00Z'), venueNameEn: 'Churchill Downs',
        venueNameJa: null, venueTimezone: 'America/Kentucky/Louisville', venueDirection: 'left',
      },
      items: [{
        orderItemId: 1, raceDayId: 1, onDate: '2027-05-01', firstRaceAt: new Date('2027-05-01T14:30:00Z'), seatId: 1, standCode: 'main', standKind: 'reserved', row: 'E', number: 9,
        priceMinor: 15000, ticketCode: 'T23456789ABC', ticketStatus: 'valid',
        isTransferredOut: false, hasPendingTransfer: false,
      }],
      addOns: [], invoices: [], payments: [], refunds: [],
    },
    raceNameEn: 'Kentucky Derby', raceNameJa: null, venueSlug: 'churchill-downs',
    venueSurface: ['dirt'], venueDirection: 'left',
    ticketQrUrls: { T23456789ABC: 'data:image/png;base64,iVBORw0KGgo=' },
    hasDeclinedLatest: false, isLateOrMismatchRefund: false,
    ticketTransfersByItemId: {
      1: { ticketId: 10, canTransfer: true, pendingTransfer: null, acceptedTransfer: null, resaleStatus: null },
    },
    ...overrides,
  };
}

describe('transfer messages integrity', () => {
  it('keeps parity, British spelling, no em/en dashes, and actionable copy across en/ja/vi', () => {
    const enFlat = flatten(enTransfer.transfer);
    const jaFlat = flatten(jaTransfer.transfer);
    const viFlat = flatten(viTransfer.transfer);
    expect(Object.keys(jaFlat).sort()).toEqual(Object.keys(enFlat).sort());
    expect(Object.keys(viFlat).sort()).toEqual(Object.keys(enFlat).sort());
    expect(enFlat.action).toBe('Send this ticket');
    expect(enFlat.recall).toBe('Take it back');
    for (const [loc, flat] of [['en', enFlat], ['ja', jaFlat], ['vi', viFlat]] as const) {
      for (const [k, v] of Object.entries(flat)) {
        expect(v, `${loc}.${k} dash`).not.toMatch(/[\u2013\u2014]/);
        if (loc === 'en') {
          expect(v, `en.${k} US spelling`).not.toMatch(/\b(canceled|canceling|organizer)\b/i);
        }
      }
    }
  });
});

describe('SendTransferForm', () => {
  it('renders named email field, consequence sentence, demo note, and >=16px text', async () => {
    const messages = await loadMessages('en');
    const fieldId = 'transfer-recipient-email-T23456789ABC';
    const html = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'America/New_York' },
        createElement(TransferExpiryProvider, { hours: 6 }, createElement(SendTransferForm, {
          ticketCode: 'T23456789ABC', locale: 'en', viewerIsDemo: true,
          initialState: {
            status: 'error', attemptId: 1, message: 'Enter a valid email address.',
            errorCode: 'INVALID_EMAIL',
            errors: [{ fieldId, fieldLabel: 'Recipient email', message: 'Enter a valid email address.' }],
            fieldErrors: { [fieldId]: 'Enter a valid email address.' },
            values: { toEmail: 'bad-email' },
          },
        })),
      ),
    );
    expect(html).toContain(`for="${fieldId}"`);
    expect(html).toContain('value="bad-email"');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('data-rr-form-error-summary');
    expect(html).toContain('Recipient email: Enter a valid email address.');
    expect(html).toContain('valid for 6 hours (');
    expect(html).toContain(enTransfer.transfer.demoNote);
    // Field/FormErrorSummary use text-sm which maps to max(16px, 0.9rem) in tokens.css.
    // Check that SendTransferForm itself introduces no text-xs / sub-16px classes.
    expect(html).not.toMatch(/\btext-xs\b/);
    expect(html).not.toMatch(/text-\[0\.(?:[0-7]\d*|8[0-8]\d*)(?:rem|em)\]/);
  });
});

describe('TicketPass transfer states', () => {
  it('shows Send this ticket and QR for own valid ticket', async () => {
    const messages = await loadMessages('en');
    const html = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'America/New_York' },
        createElement(TicketPass, {
          ticket: makeTicket(), locale: 'en', justCancelled: false,
          onCancelled: vi.fn(), viewerIsDemo: false, viewerEmailVerified: true,
          nowMs: Date.parse('2027-04-10T10:00:00Z'),
        }),
      ),
    );
    expect(html).toContain('href="/tickets/T23456789ABC/transfer"');
    expect(html).toContain('Send this ticket');
    expect(html).toContain('<img');
  });

  it('hides QR, shows masked recipient and Take it back when pending, and omits too-late note', async () => {
    const messages = await loadMessages('en');
    const pendingTicket = makeTicket({
      qrPayload: null, qrDataUrl: null,
      refundQuote: { allowed: false, reason: 'transfer_pending' },
      pendingTransfer: { id: 77, toEmailMasked: 'b***@e***.com', expiresAt: new Date('2027-04-20T14:00:00Z') },
    });
    const html = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'America/New_York' },
        createElement(TicketPass, {
          ticket: pendingTicket, locale: 'en', justCancelled: false,
          onCancelled: vi.fn(), viewerIsDemo: false, viewerEmailVerified: true,
          nowMs: Date.parse('2027-04-10T10:00:00Z'),
        }),
      ),
    );
    expect(html).not.toContain('<img');
    expect(html).toContain('b***@e***.com');
    expect(html).toContain('Take it back');
    expect(html).toContain(enTransfer.transfer.qrPausedNote);
    expect(html).not.toContain('Self-cancellation is closed');
  });
});

describe('TicketsShell received and outgoing transfer states', () => {
  it('marks received ticket, shows Return to sender, and hides order, price, invoices, and cancel', async () => {
    const messages = await loadMessages('en');
    const received = makeTicket({
      isOriginalBuyer: false, transferredFromName: 'Alice Sender', orderCode: '',
      priceMinor: 0, invoiceNumbers: [], invoiceLinks: [],
      refundQuote: { allowed: false, reason: 'not_original_buyer' }, canReturn: true,
    });
    const html = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'America/New_York' },
        createElement(TicketPass, {
          ticket: received, locale: 'en', justCancelled: false,
          onCancelled: vi.fn(), viewerIsDemo: false, viewerEmailVerified: true,
          nowMs: Date.parse('2027-04-10T10:00:00Z'),
        }),
      ),
    );
    expect(html).toContain('Received from Alice Sender');
    expect(html).toContain('<img');
    expect(html).toContain('/api/tickets/T23456789ABC/calendar');
    expect(html).toContain('href="/tickets/T23456789ABC/return"');
    expect(html).not.toContain('Price paid');
    expect(html).not.toContain('Order details');
    expect(html).not.toContain('Cancel ticket');
    expect(html).not.toContain('Self-cancellation is closed');
  });

  it('omits empty state in TicketsShell when only outgoing transferred tickets exist', async () => {
    const messages = await loadMessages('en');
    const html = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'America/New_York' },
        createElement(TicketsShell, {
          tickets: [], outgoingTransfers: [makeOutgoing()],
          nowIso: '2027-04-19T10:00:00Z', locale: 'en',
          viewerIsDemo: false, viewerEmailVerified: true,
        }),
      ),
    );
    expect(html).not.toContain('No tickets yet');
    expect(html).toContain('Sent tickets');
    expect(html).toContain('T•••••••9XYZ');
    expect(html).toContain('a***@e***.com');
    expect(html).not.toContain('<img');
  });
});

describe('OutgoingTransfers resolved timestamps', () => {
  it('uses resolvedInfo (not until) for returned and expired outgoing transfers', async () => {
    const messages = await loadMessages('en');
    const html = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'America/New_York' },
        createElement(TicketsShell, {
          tickets: [],
          outgoingTransfers: [
            makeOutgoing({ id: 56, status: 'returned', effectiveStatus: 'returned' }),
            makeOutgoing({ id: 57, status: 'expired', effectiveStatus: 'expired' }),
          ],
          nowIso: '2027-04-19T10:00:00Z', locale: 'en',
          viewerIsDemo: false, viewerEmailVerified: true,
        }),
      ),
    );
    expect(html).toContain('updated ');
    expect(html).not.toContain('until ');
  });
});

describe('OrderTicketReveal transfer banner', () => {
  it('renders initialTransferBanner inside FormStatusBanner', async () => {
    const messages = await loadMessages('en');
    const html = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'America/New_York' },
        createElement(OrderTicketReveal, {
          data: makeOrderData(), locale: 'en', shouldAnimateOnArrival: false,
          viewerIsDemo: false, viewerEmailVerified: true,
          initialTransferBanner: 'Invite taken back. Your ticket and QR code are active again.',
          initialTransferKey: 'recalled:77',
        }),
      ),
    );
    expect(html).toContain('role="status"');
    expect(html).toContain('data-rr-form-status=""');
    expect(html).toContain('Invite taken back. Your ticket and QR code are active again.');
  });
});

describe('formatTransferDateTime dual timezone', () => {
  it('includes viewer timezone label alongside venue time for en, ja, and vi', () => {
    const sample = new Date('2027-05-01T14:30:00Z');
    const jaText = formatTransferDateTime(sample, 'America/Kentucky/Louisville', 'ja');
    expect(jaText).toContain('日本時間：');
    expect(jaText).toContain('EDT');
    const viText = formatTransferDateTime(sample, 'Asia/Tokyo', 'vi');
    expect(viText).toContain('Giờ Việt Nam:');
    expect(viText).toContain('JST');
    const enText = formatTransferDateTime(sample, 'Asia/Tokyo', 'en');
    expect(enText).toContain('New York time:');
    expect(enText).toContain('JST');
    expect(formatTransferDateTime('not-a-date', 'Asia/Tokyo', 'en')).toBe('');
  });
});

describe('transfer form submit buttons', () => {
  it('renders enabled SubmitButton without native disabled attribute across transfer forms', async () => {
    const messages = await loadMessages('en');
    for (const node of [
      createElement(SendTransferForm, { ticketCode: 'T23456789ABC', locale: 'en', viewerIsDemo: false }),
      createElement(ReturnTicketForm, { ticketCode: 'T23456789ABC', locale: 'en' }),
      createElement(RecallTransferForm, {
        transferId: 1,
        toEmailMasked: 'a***@e***.com',
        expiresAt: new Date('2027-04-20T14:00:00Z'),
        venueTimezone: 'Asia/Tokyo',
        locale: 'en',
      }),
    ]) {
      const html = renderToStaticMarkup(
        createElement(Provider, { locale: 'en', messages, timeZone: 'America/New_York' }, node),
      );
      expect(html).toContain('type="submit"');
      expect(html).not.toMatch(/<button[^>]*\sdisabled(?:=|\s|>)/);
    }
  });
});

describe('OrderTicketReveal transfer states', () => {
  it('shows Send this ticket on own valid item, hides QR when pending or sent', async () => {
    const messages = await loadMessages('en');
    const ownHtml = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'America/New_York' },
        createElement(OrderTicketReveal, {
          data: makeOrderData(), locale: 'en', shouldAnimateOnArrival: false,
          viewerIsDemo: false, viewerEmailVerified: true,
        }),
      ),
    );
    expect(ownHtml).toContain('Send this ticket');
    expect(ownHtml).toContain('<img');

    const pendingData = makeOrderData({
      ticketQrUrls: {},
      ticketTransfersByItemId: {
        1: { ticketId: 10, canTransfer: false, pendingTransfer: { id: 88, toEmailMasked: 'p***@e***.com', expiresAt: new Date('2027-04-20T14:00:00Z') }, acceptedTransfer: null, resaleStatus: null },
      },
    });
    pendingData.order.items[0]!.hasPendingTransfer = true;
    const pendingHtml = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'America/New_York' },
        createElement(OrderTicketReveal, {
          data: pendingData, locale: 'en', shouldAnimateOnArrival: false,
          viewerIsDemo: false, viewerEmailVerified: true,
        }),
      ),
    );
    expect(pendingHtml).not.toContain('<img');
    expect(pendingHtml).not.toContain('/calendar?');
    expect(pendingHtml).toContain('p***@e***.com');
    expect(pendingHtml).toContain('Take it back');

    const sentData = makeOrderData({
      ticketQrUrls: {},
      ticketTransfersByItemId: {
        1: { ticketId: 10, canTransfer: false, pendingTransfer: null, acceptedTransfer: { toEmailMasked: 's***@e***.com', recipientDeleted: false }, resaleStatus: null },
      },
    });
    sentData.order.items[0]!.ticketCode = 'T•••••••9ABC';
    sentData.order.items[0]!.isTransferredOut = true;
    const sentHtml = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'America/New_York' },
        createElement(OrderTicketReveal, {
          data: sentData, locale: 'en', shouldAnimateOnArrival: false,
          viewerIsDemo: false, viewerEmailVerified: true,
        }),
      ),
    );
    expect(sentHtml).not.toContain('<img');
    expect(sentHtml).not.toContain('/calendar?');
    expect(sentHtml).toContain('Sent to s***@e***.com');
  });
});
