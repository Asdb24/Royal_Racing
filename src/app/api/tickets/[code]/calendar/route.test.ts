import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { orders, payments, raceDays, seats, stands, tickets, users, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { holdSeats } from '@/modules/booking';
import { settlePayment } from '@/modules/payments';
import { handleTicketCalendarRequest } from './calendar-response';

let db: Db;
let ticketCode: string;

beforeEach(async () => {
  db = await createTestDb();
  const [venue] = await db.insert(venues).values({
    slug: 'churchill-downs', nameEn: 'Churchill Downs', country: 'US', region: 'Kentucky',
    timezone: 'America/Kentucky/Louisville', lat: 38.2, lng: -85.77, surface: ['dirt'],
    direction: 'left', disciplines: ['gallop'], organiser: 'US', status: 'active', sourceUrl: 'https://www.kentuckyderby.com',
  }).returning();
  const [stand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 10, covered: true, trackView: 'finish',
  }).returning();
  const [seat] = await db.insert(seats).values({ standId: stand!.id, block: 1, row: 'E', number: 8, type: 'standard' }).returning();
  const [day] = await db.insert(raceDays).values({
    slug: 'churchill-2027-05-01', venueId: venue!.id, onDate: '2027-05-01',
    firstRaceAt: new Date('2027-05-01T15:00:00Z'), status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  await db.execute(sql`INSERT INTO race_day_stands (race_day_id, stand_id, venue_id, price_minor, currency) VALUES (${day!.id}, ${stand!.id}, ${venue!.id}, 14000, 'USD')`);
  await db.insert(users).values([
    { id: 'owner', name: 'Owner', email: 'owner@example.com', emailVerified: true },
    { id: 'other', name: 'Other', email: 'other@example.com', emailVerified: true },
    { id: 'admin', name: 'Admin', email: 'admin@example.com', emailVerified: true, role: 'admin' },
  ]);
  const h = await holdSeats(db, { userId: 'owner', raceDayId: day!.id, seatIds: [seat!.id], locale: 'en' });
  if (!h.ok) throw new Error('hold failed');
  await db.insert(payments).values({ orderId: h.value.orderId, gateway: 'simulator', gatewayRef: 'cal_1', amountMinor: 14000, currency: 'USD', status: 'open' });
  await settlePayment(db, {
    gateway: 'simulator', eventId: 'cal_e1', gatewayRef: 'cal_1', type: 'succeeded',
    amountMinor: 14000, currency: 'USD', chargeRef: 'ch_1', paidAt: new Date(),
  });
  ticketCode = (await db.select().from(tickets))[0]!.code;
});

afterEach(() => vi.unstubAllEnvs());

describe('GET /api/tickets/[code]/calendar', () => {
  it('serves a demo ticket to its holder only while the demo is on', async () => {
    await db.update(orders).set({ isDemo: true });
    const owner = { id: 'owner', name: 'Owner', email: 'owner@example.com', emailVerified: true, role: 'customer' as const, locale: 'en' as const };
    const ask = () => handleTicketCalendarRequest(
      new Request(`http://localhost/api/tickets/${ticketCode}/calendar`), { code: ticketCode }, { db, viewer: owner },
    );
    vi.stubEnv('DEMO_MODE', 'true');
    expect((await ask()).status).toBe(200);
    vi.stubEnv('DEMO_MODE', 'false');
    expect((await ask()).status).toBe(404);
  });

  it('returns identical 404 for another user and nonexistent ticket', async () => {
    const otherViewer = { id: 'other', name: 'Other', email: 'other@example.com', emailVerified: true, role: 'customer' as const, locale: 'en' as const };
    const rOther = await handleTicketCalendarRequest(
      new Request(`http://localhost/api/tickets/${ticketCode}/calendar`),
      { code: ticketCode },
      { db, viewer: otherViewer },
    );
    const rMissing = await handleTicketCalendarRequest(
      new Request('http://localhost/api/tickets/T22222222222/calendar'),
      { code: 'T22222222222' },
      { db, viewer: otherViewer },
    );
    expect(rOther.status).toBe(404);
    expect(rMissing.status).toBe(404);
    expect(await rOther.text()).toBe(await rMissing.text());
    expect(rOther.headers.get('cache-control')).toBe('private, no-store');
  });

  it('returns valid ICS with UTC DTSTART for owner and rejects invalid locale', async () => {
    const owner = { id: 'owner', name: 'Owner', email: 'owner@example.com', emailVerified: true, role: 'customer' as const, locale: 'en' as const };
    const bad = await handleTicketCalendarRequest(
      new Request(`http://localhost/api/tickets/${ticketCode}/calendar?locale=fr`),
      { code: ticketCode },
      { db, viewer: owner },
    );
    expect(bad.status).toBe(400);

    const ok = await handleTicketCalendarRequest(
      new Request(`http://localhost/api/tickets/${ticketCode}/calendar?locale=ja`),
      { code: ticketCode },
      { db, viewer: owner },
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toContain('text/calendar');
    const text = await ok.text();
    expect(text).toContain('DTSTART:20270501T150000Z');
  });
});
