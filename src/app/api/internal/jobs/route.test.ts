import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { orders, payments, raceDays, rateLimits, refunds, seatClaims, seats, stands, tickets, users, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { holdSeats } from '@/modules/booking';
import { type OutboxHandlers } from '@/modules/outbox';
import { reconcileCancelledRaceDay, settlePayment } from '@/modules/payments';
import { bearerMatches, handleJobsRequest } from './jobs-response';

const JOBS_SECRET = 'jobs-test-secret-0123456789abcdefgh';
const noopHandlers = (): OutboxHandlers => ({
  order_paid_mail: async () => {}, late_refund_mail: async () => {},
  ticket_cancelled_mail: async () => {}, transfer_invite_mail: async () => {},
  transfer_accepted_mail: async () => {}, transfer_recalled_mail: async () => {},
  transfer_returned_mail: async () => {}, transfer_cancelled_mail: async () => {},
  ballot_won_mail: async () => {}, ballot_lost_mail: async () => {}, ballot_expired_mail: async () => {},
  dispatch_race_alerts: async () => {}, race_alert_mail: async () => {},
  advance_waitlist: async () => {}, waitlist_offer_mail: async () => {},
  waitlist_skipped_mail: async () => {}, waitlist_cancelled_mail: async () => {},
  resale_sold_mail: async () => {},
  send_refund: async () => {}, expire_payment: async () => {},
});

let db: Db;
beforeEach(async () => { db = await createTestDb(); });

describe('bearerMatches', () => {
  it('matches exact Bearer tokens and rejects different lengths, empty, and non-Bearer headers', () => {
    expect(bearerMatches(JOBS_SECRET, `Bearer ${JOBS_SECRET}`)).toBe(true);
    expect(bearerMatches(JOBS_SECRET, `Bearer ${JOBS_SECRET}extra`)).toBe(false);
    expect(bearerMatches(JOBS_SECRET, 'Bearer short')).toBe(false);
    expect(bearerMatches(JOBS_SECRET, '')).toBe(false);
    expect(bearerMatches('', `Bearer ${JOBS_SECRET}`)).toBe(false);
    expect(bearerMatches(JOBS_SECRET, `Basic ${JOBS_SECRET}`)).toBe(false);
    expect(bearerMatches(JOBS_SECRET, null)).toBe(false);
  });
});

describe('POST /api/internal/jobs auth', () => {
  it.each([undefined, 'Bearer sai', 'Bearer '] as const)('thiếu hoặc sai khoá (%s): 401', async (authHeader) => {
    const headers = new Headers();
    if (authHeader !== undefined) headers.set('authorization', authHeader);
    const res = await handleJobsRequest(new Request('http://localhost/api/internal/jobs', { method: 'POST', headers }), { db, secret: JOBS_SECRET, jobsDeps: { handlers: noopHandlers() } });
    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});

async function seedCancelledDayWithOrders() {
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo', nameEn: 'Tokyo', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
    lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left', disciplines: ['gallop'],
    organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [stand] = await db.insert(stands).values({ venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 10, covered: true, trackView: 'finish' }).returning();
  const [seat1, seat2] = await db.insert(seats).values([
    { standId: stand!.id, block: 1, row: 'A', number: 1, type: 'standard' },
    { standId: stand!.id, block: 1, row: 'A', number: 2, type: 'standard' },
  ]).returning();
  const [day] = await db.insert(raceDays).values({
    slug: 'tokyo-2027-05-30', venueId: venue!.id, onDate: '2027-05-30',
    firstRaceAt: new Date(Date.now() + 10 * 86_400_000), status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  await db.execute(sql`INSERT INTO race_day_stands (race_day_id, stand_id, venue_id, price_minor, currency) VALUES (${day!.id}, ${stand!.id}, ${venue!.id}, 5000, 'JPY')`);
  await db.insert(users).values([
    { id: 'u1', name: 'One', email: 'u1@example.com', emailVerified: true },
    { id: 'u2', name: 'Two', email: 'u2@example.com', emailVerified: true },
  ]);
  const h1 = await holdSeats(db, { userId: 'u1', raceDayId: day!.id, seatIds: [seat1!.id], locale: 'en' });
  const h2 = await holdSeats(db, { userId: 'u2', raceDayId: day!.id, seatIds: [seat2!.id], locale: 'en' });
  if (!h1.ok || !h2.ok) throw new Error('hold failed');
  await db.insert(payments).values({ orderId: h1.value.orderId, gateway: 'simulator', gatewayRef: 's1', amountMinor: 5000, currency: 'JPY', status: 'open' });
  await settlePayment(db, { gateway: 'simulator', eventId: 'e1', gatewayRef: 's1', type: 'succeeded', amountMinor: 5000, currency: 'JPY', chargeRef: 'c1', paidAt: new Date() });
  await db.update(raceDays).set({ status: 'cancelled' }).where(eq(raceDays.id, day!.id));
  await db.execute(sql`UPDATE orders SET expires_at = clock_timestamp() - interval '1 minute' WHERE id = ${h2.value.orderId}`);
  return { order1Id: h1.value.orderId };
}

describe('POST /api/internal/jobs reconciliation', () => {
  it('expires overdue orders and refunds importer-cancelled race days idempotently', async () => {
    const { order1Id } = await seedCancelledDayWithOrders();
    const callJobs = () => handleJobsRequest(
      new Request('http://localhost/api/internal/jobs', { method: 'POST', headers: { authorization: `Bearer ${JOBS_SECRET}` } }),
      { db, secret: JOBS_SECRET, jobsDeps: { handlers: noopHandlers(), cancelRaceDay: async (id) => { await reconcileCancelledRaceDay(db, { raceDayId: id, note: 'importer cancel' }); } } },
    );
    const first = await callJobs();
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ expiredOrders: 1, cancelledRaceDays: 1 });
    expect((await db.select().from(tickets))[0]?.status).toBe('cancelled');
    expect(await db.select().from(refunds)).toHaveLength(1);
    expect(await db.select().from(seatClaims)).toHaveLength(0);

    const second = await callJobs();
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ expiredOrders: 0, cancelledRaceDays: 0 });
    expect(await db.select().from(refunds)).toHaveLength(1);
    expect((await db.select().from(orders).where(eq(orders.id, order1Id)))[0]?.status).toBe('refunded');
  });

  it('prunes stale rate_limits rows older than 24h during job runs (OP-6)', async () => {
    const oldMs = Date.now() - 25 * 3_600_000;
    const recentMs = Date.now() - 60_000;
    await db.insert(rateLimits).values([
      { id: 'rl-old', key: 'email-rl:old', count: 3, lastRequest: oldMs },
      { id: 'rl-new', key: 'email-rl:new', count: 1, lastRequest: recentMs },
    ]);
    const res = await handleJobsRequest(
      new Request('http://localhost/api/internal/jobs', { method: 'POST', headers: { authorization: `Bearer ${JOBS_SECRET}` } }),
      { db, secret: JOBS_SECRET, jobsDeps: { handlers: noopHandlers() } },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ cleanedRateLimits: 1 });
    expect((await db.select({ id: rateLimits.id }).from(rateLimits)).map((r) => r.id)).toEqual(['rl-new']);
  });
});
