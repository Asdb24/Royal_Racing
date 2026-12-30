import type { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { orders, payments, raceDays, raceDayStands, seats, stands, users, venues } from '@/db/schema';
import { createTestDbWithClient } from '@/db/testing';
import { adminRefundOrder } from '@/modules/admin';
import type { Viewer } from '@/modules/identity';
import { createSimulatorGateway, refundOrder, settlePayment } from '@/modules/payments';

function traceLocks(pglite: PGlite) {
  const events: string[] = [];
  const record = (text: string) => {
    const q = text.replace(/\s+/g, ' ');
    if (/FROM race_days rd .*FOR SHARE OF rd/i.test(q)) events.push('1:race_days');
    else if (/FROM packages WHERE id = .*FOR SHARE/i.test(q)) events.push('2:packages');
    else if (/FROM users WHERE id IN .*ORDER BY id ASC FOR UPDATE/i.test(q)) events.push('5:users');
    else if (/FROM orders WHERE id = .*FOR UPDATE/i.test(q)) events.push('6:orders');
    else if (/FROM payments WHERE order_id = .*FOR UPDATE/i.test(q)) events.push('7:payments');
    else if (/FROM seats WHERE id IN .*ORDER BY id FOR NO KEY UPDATE/i.test(q)) events.push('9:seats');
    else if (/FROM seat_claims WHERE order_id = .*FOR UPDATE/i.test(q)) events.push('10:seat_claims');
    else if (/FROM tickets t .*FOR UPDATE OF t/i.test(q)) events.push('11:tickets');
    else if (/FROM ticket_transfers WHERE ticket_id IN .*ORDER BY id ASC FOR UPDATE/i.test(q)) events.push('12:ticket_transfers');
  };
  const origTx = pglite.transaction.bind(pglite);
  pglite.transaction = (async (cb: Parameters<PGlite['transaction']>[0]) =>
    origTx((tx) => {
      const tq = tx.query.bind(tx);
      tx.query = ((...args: Parameters<typeof tq>) => { record(String(args[0])); return tq(...args); }) as typeof tq;
      return cb(tx);
    })) as PGlite['transaction'];
  return { events, restore: () => { pglite.transaction = origTx; } };
}

async function seedPaidOrder(db: Db, code: string, ref: string, seatNumber: number) {
  const existingVenues = await db.select().from(venues);
  const venue = existingVenues[0] ?? (await db.insert(venues).values({
    slug: 'tokyo', nameEn: 'Tokyo', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
    lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left', disciplines: ['gallop'],
    organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning())[0]!;
  const existingStands = await db.select().from(stands);
  const stand = existingStands[0] ?? (await db.insert(stands).values({
    venueId: venue.id, code: 'finish', kind: 'reserved', capacity: 10, covered: true, trackView: 'finish',
  }).returning())[0]!;
  const [seat] = await db.insert(seats).values({ standId: stand.id, block: 1, row: 'A', number: seatNumber, type: 'standard' }).returning();
  const existingDays = await db.select().from(raceDays);
  const day = existingDays[0] ?? (await db.insert(raceDays).values({
    slug: 'tokyo-2027-05-30', venueId: venue.id, onDate: '2027-05-30',
    firstRaceAt: new Date(Date.now() + 20 * 86_400_000), status: 'on_sale', dateStatus: 'confirmed',
  }).returning())[0]!;
  if (existingDays.length === 0) {
    await db.insert(raceDayStands).values({ raceDayId: day.id, standId: stand.id, venueId: venue.id, priceMinor: 10000, currency: 'JPY' });
    await db.insert(users).values([
      { id: 'u-adm', name: 'Admin', email: 'adm@example.com', emailVerified: true, role: 'admin', isDemo: false },
      { id: 'u-buy', name: 'Buyer', email: 'buy@example.com', emailVerified: true, role: 'customer', isDemo: false },
    ]);
  }
  const [ord] = await db.insert(orders).values({
    code, userId: 'u-buy', raceDayId: day.id, status: 'pending', currency: 'JPY', totalMinor: 10000,
    locale: 'en', expiresAt: new Date(Date.now() + 600_000), isDemo: false,
  }).returning();
  await db.execute(sql`INSERT INTO order_items (order_id, race_day_id, seat_id, stand_id, price_minor, currency) VALUES (${ord!.id}, ${day.id}, ${seat!.id}, ${stand.id}, 10000, 'JPY')`);
  await db.execute(sql`INSERT INTO seat_claims (race_day_id, seat_id, user_id, order_id, state, expires_at) VALUES (${day.id}, ${seat!.id}, 'u-buy', ${ord!.id}, 'held', clock_timestamp() + interval '10 minutes')`);
  await db.insert(payments).values({ orderId: ord!.id, gateway: 'simulator', gatewayRef: ref, amountMinor: 10000, currency: 'JPY', status: 'open' });
  createSimulatorGateway({ secret: 's'.repeat(32), siteUrl: 'http://localhost:3100' });
  await settlePayment(db, { gateway: 'simulator', eventId: `ev-${ref}`, gatewayRef: ref, type: 'succeeded', amountMinor: 10000, currency: 'JPY', chargeRef: `ch-${ref}`, paidAt: new Date() });
  return ord!;
}

describe('shared refund lock helpers preserve canonical 16-step lock order', () => {
  it('locks tables in exact ascending order for both adminRefundOrder and refundOrder', async () => {
    const { db, client } = await createTestDbWithClient();
    const o1 = await seedPaidOrder(db, 'RR23456789', 'ref-1', 1);
    const o2 = await seedPaidOrder(db, 'RR3456789A', 'ref-2', 2);
    const admin: Viewer = { id: 'u-adm', name: 'Admin', email: 'adm@example.com', emailVerified: true, role: 'admin', locale: 'en', isDemo: false };
    const expected = ['1:race_days', '5:users', '6:orders', '7:payments', '9:seats', '10:seat_claims', '11:tickets', '12:ticket_transfers'];

    const spy1 = traceLocks(client);
    const r1 = await adminRefundOrder(db, admin, { orderId: o1.id, expectedAmountMinor: 10000, note: 'order check' });
    spy1.restore();
    expect(r1.ok).toBe(true);
    expect(spy1.events).toEqual(expected);

    const spy2 = traceLocks(client);
    const r2 = await refundOrder(db, admin, { orderId: o2.id, note: 'order check' });
    spy2.restore();
    expect(r2.ok).toBe(true);
    expect(spy2.events).toEqual(expected);
  });
});
