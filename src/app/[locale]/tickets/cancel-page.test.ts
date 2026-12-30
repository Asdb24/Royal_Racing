import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { loadMessages } from '@/i18n/messages';
import { tickets } from '@/db/schema';
import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { createTestDb } from '@/db/testing';
import { holdSeats } from '@/modules/booking';
import { settlePayment } from '@/modules/payments';
import { payments, raceDays, seats, stands, users, venues } from '@/db/schema';
import { sql } from 'drizzle-orm';
import type { EnrichedTicketItem } from './ticket-page-data';
import { loadTicketForCancelPageWithDb } from './cancel-page-data';
import { processCancelTicketForm } from './cancel-form-action';
import { CancelTicketDialog } from '@/ui/tickets/cancel-ticket-dialog';
import { CancelTicketPageView } from '@/ui/tickets/cancel-ticket-page-view';

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));

const TICKET_SECRET = 'cancel-page-test-secret-0123456789abcd';
const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

async function seedOwnedTicket(): Promise<{ db: Db; ticketCode: string; priceMinor: number }> {
  const db = await createTestDb();
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo', nameEn: 'Tokyo Racecourse', nameJa: '東京競馬場', country: 'JP', region: 'Tokyo',
    timezone: 'Asia/Tokyo', lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left',
    disciplines: ['gallop'], organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [stand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 10, covered: true, trackView: 'finish',
  }).returning();
  const [seat] = await db.insert(seats).values({ standId: stand!.id, block: 1, row: 'E', number: 8, type: 'standard' }).returning();
  const [day] = await db.insert(raceDays).values({
    slug: 'tokyo-2027-05-30', venueId: venue!.id, onDate: '2027-05-30',
    firstRaceAt: new Date(Date.now() + 14 * 86_400_000), status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  await db.execute(sql`INSERT INTO race_day_stands (race_day_id, stand_id, venue_id, price_minor, currency) VALUES (${day!.id}, ${stand!.id}, ${venue!.id}, 3300, 'JPY')`);
  await db.insert(users).values([
    { id: 'owner', name: 'Owner', email: 'owner@example.com', emailVerified: true },
    { id: 'other', name: 'Other', email: 'other@example.com', emailVerified: true },
  ]);
  const held = await holdSeats(db, { userId: 'owner', raceDayId: day!.id, seatIds: [seat!.id], locale: 'en' });
  if (!held.ok) throw new Error('hold failed');
  await db.insert(payments).values({ orderId: held.value.orderId, gateway: 'simulator', gatewayRef: 'pay_u1', amountMinor: 3300, currency: 'JPY', status: 'open' });
  await settlePayment(db, {
    gateway: 'simulator', eventId: 'evt_u1', gatewayRef: 'pay_u1', type: 'succeeded',
    amountMinor: 3300, currency: 'JPY', chargeRef: 'ch_u1', paidAt: new Date(),
  });
  const [ticket] = await db.select().from(tickets);
  return { db, ticketCode: ticket!.code, priceMinor: 3300 };
}

function makeFakeTicket(code: string): EnrichedTicketItem {
  return {
    id: 1, code, orderCode: 'RR23456789', orderStatus: 'paid', qrVersion: 1,
    raceDayId: 1, raceDaySlug: 'tokyo-2027-05-30',
    raceDayStatus: 'on_sale', onDate: '2027-05-30', firstRaceAt: new Date('2027-05-30T06:40:00Z'),
    venueNameEn: 'Tokyo Racecourse', venueNameJa: '東京競馬場', venueRegion: 'Tokyo', venueTimezone: 'Asia/Tokyo',
    venueSlug: 'tokyo', venueSurface: ['turf'], venueDirection: 'left', partialBeforeHours: 48,
    raceNameEn: 'Tokyo Yushun', raceNameJa: '東京優駿', standCode: 'finish', standKind: 'reserved',
    row: 'E', number: 8, seatLabel: 'E8', priceMinor: 3300, currency: 'JPY', status: 'valid',
    usedAt: null, cancelledAt: null,
    qrPayload: 'RR1.demo', qrDataUrl: null, invoiceNumbers: ['RR-2026-000001'],
    invoiceLinks: [{ number: 'RR-2026-000001', kind: 'invoice' }],
    isLastValidTicket: true, activeAddOnsMinor: 0,
    isOriginalBuyer: true, transferredFromName: null, pendingTransfer: null, canReturn: false,
    packageId: null, packageSlug: null, packageNameEn: null, packageNameJa: null, packageNameVi: null,
    refundQuote: { allowed: true, amountMinor: 3300, bps: 10000 },
  };
}

describe('U-1 no-JS ticket cancellation confirmation page', () => {
  it('renders a direct link to /tickets/[code]/cancel inside CancelTicketDialog for no-JS users', async () => {
    const messages = await loadMessages('en');
    const html = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'America/New_York' },
        createElement(CancelTicketDialog, {
          ticket: makeFakeTicket('T23456789ABC'),
          locale: 'en',
          onCancelled: () => {},
        }),
      ),
    );
    expect(html).toContain('href="/tickets/T23456789ABC/cancel"');
  });

  it('loads ticket only for owner and returns null for another user (404)', async () => {
    const { db, ticketCode } = await seedOwnedTicket();
    expect(await loadTicketForCancelPageWithDb(db, 'other', ticketCode, TICKET_SECRET)).toBeNull();
    expect(await loadTicketForCancelPageWithDb(db, 'owner', 'T99999999999', TICKET_SECRET)).toBeNull();
    const loaded = await loadTicketForCancelPageWithDb(db, 'owner', ticketCode, TICKET_SECRET);
    expect(loaded?.code).toBe(ticketCode);
    expect(loaded?.refundQuote).toEqual({ allowed: true, amountMinor: 3300, bps: 10000 });
  });

  it('refuses cancellation when refund amount changed and cancels when it matches', async () => {
    const { db, ticketCode, priceMinor } = await seedOwnedTicket();
    const changed = await processCancelTicketForm({
      db, userId: 'owner', locale: 'en', ticketCode, expectedAmountMinor: String(priceMinor - 100),
    });
    expect(changed).toEqual({ kind: 'redirect', path: `/tickets/${ticketCode}/cancel?changed=1` });
    expect((await db.select().from(tickets).where(eq(tickets.code, ticketCode)))[0]?.status).toBe('valid');

    const foreign = await processCancelTicketForm({
      db, userId: 'other', locale: 'en', ticketCode, expectedAmountMinor: String(priceMinor),
    });
    expect(foreign).toEqual({ kind: 'not_found' });

    const ok = await processCancelTicketForm({
      db, userId: 'owner', locale: 'en', ticketCode, expectedAmountMinor: String(priceMinor),
    });
    expect(ok).toEqual({ kind: 'success', path: `/tickets?cancelled=${ticketCode}` });
    expect((await db.select().from(tickets).where(eq(tickets.code, ticketCode)))[0]?.status).toBe('cancelled');
  });

  it.each(['en', 'ja', 'vi'] as const)('renders server confirmation view cleanly in %s with no em/en dashes', async (locale) => {
    const messages = await loadMessages(locale);
    const html = renderToStaticMarkup(
      createElement(Provider, { locale, messages, timeZone: locale === 'ja' ? 'Asia/Tokyo' : 'UTC' },
        createElement(CancelTicketPageView, {
          ticket: makeFakeTicket('T23456789ABC'),
          locale,
          amountChanged: true,
          errorCode: null,
          formAction: async () => {},
        }),
      ),
    );
    expect(html).toContain('<form');
    expect(html).toContain('name="expectedAmountMinor" value="3300"');
    expect(html).toContain('href="/tickets"');
    expect(html).toContain('min-h-[44px]');
    expect(html).not.toMatch(/[\u2013\u2014]/);
  });
});
