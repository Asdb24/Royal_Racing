import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { orderItems, orders, raceDays, raceDayStands, seatClaims, seats, stands, users, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { holdGeneral, holdSeats } from './hold';
import { pendingOrderContextMatches, preReadPendingOrderContext } from './hold-tx-days';

async function seedTwoDays() {
  const db = await createTestDb();
  const [venue] = await db
    .insert(venues)
    .values({
      slug: 'tokyo-days',
      nameEn: 'Tokyo',
      country: 'JP',
      region: 'Tokyo',
      timezone: 'Asia/Tokyo',
      lat: 35.66,
      lng: 139.48,
      surface: ['turf'],
      direction: 'left',
      disciplines: ['gallop'],
      organiser: 'JRA',
      status: 'active',
      sourceUrl: 'https://example.com/tokyo',
    })
    .returning();
  const [reservedStand, generalStand] = await db
    .insert(stands)
    .values([
      { venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 10, covered: true, trackView: 'finish' },
      { venueId: venue!.id, code: 'standing', kind: 'general', capacity: 10, covered: false, trackView: 'main' },
    ])
    .returning();
  const [s1, s2, g1] = await db
    .insert(seats)
    .values([
      { standId: reservedStand!.id, block: 1, row: 'A', number: 1, type: 'standard' },
      { standId: reservedStand!.id, block: 1, row: 'A', number: 2, type: 'standard' },
      { standId: generalStand!.id, block: 1, row: 'G', number: 1, type: 'standard' },
    ])
    .returning();
  const future = Date.now() + 30 * 86_400_000;
  const [day1, day2] = await db
    .insert(raceDays)
    .values([
      { slug: 'day-1', venueId: venue!.id, onDate: '2027-06-01', firstRaceAt: new Date(future), status: 'on_sale', dateStatus: 'confirmed' },
      { slug: 'day-2', venueId: venue!.id, onDate: '2027-06-02', firstRaceAt: new Date(future + 86_400_000), status: 'on_sale', dateStatus: 'confirmed' },
    ])
    .returning();
  await db.insert(raceDayStands).values([
    { raceDayId: day1!.id, standId: reservedStand!.id, venueId: venue!.id, priceMinor: 5000, currency: 'JPY' },
    { raceDayId: day2!.id, standId: reservedStand!.id, venueId: venue!.id, priceMinor: 5000, currency: 'JPY' },
    { raceDayId: day2!.id, standId: generalStand!.id, venueId: venue!.id, priceMinor: 2000, currency: 'JPY' },
  ]);
  await db.insert(users).values({
    id: 'u-multi',
    name: 'Multi Buyer',
    email: 'multi@example.com',
    emailVerified: true,
    role: 'customer',
    locale: 'en',
  });
  return { db, day1: day1!.id, day2: day2!.id, reservedStand: reservedStand!.id, generalStand: generalStand!.id, s1: s1!.id, s2: s2!.id, g1: g1!.id };
}

describe('preReadPendingOrderContext and cross-day replacement', () => {
  it('returns null without a pending order and sorted unique IDs with multi-day items', async () => {
    const fx = await seedTwoDays();
    expect(await preReadPendingOrderContext(fx.db, 'u-multi')).toBeNull();

    const first = await holdSeats(fx.db, {
      userId: 'u-multi',
      raceDayId: fx.day1,
      seatIds: [fx.s2, fx.s1],
      locale: 'en',
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    await fx.db.insert(orderItems).values({
      orderId: first.value.orderId,
      raceDayId: fx.day2,
      seatId: fx.s1,
      standId: fx.reservedStand,
      priceMinor: 5000,
      currency: 'JPY',
    });

    const ctx = await preReadPendingOrderContext(fx.db, 'u-multi');
    expect(ctx).toEqual({
      orderId: first.value.orderId,
      raceDayIds: [fx.day1, fx.day2].sort((a, b) => a - b),
      seatIds: [fx.s1, fx.s2].sort((a, b) => a - b),
      ticketIds: [],
      resaleListingId: null,
    });
    expect(pendingOrderContextMatches(ctx, { ...ctx! })).toBe(true);
    expect(pendingOrderContextMatches(ctx, null)).toBe(false);
    expect(pendingOrderContextMatches(ctx, { ...ctx!, raceDayIds: [fx.day1] })).toBe(false);
    expect(pendingOrderContextMatches(ctx, { ...ctx!, resaleListingId: 99 })).toBe(false);
  });

  it('replaces a pending hold on day 1 with holdSeats and holdGeneral on day 2', async () => {
    const fx = await seedTwoDays();
    const hold1 = await holdSeats(fx.db, { userId: 'u-multi', raceDayId: fx.day1, seatIds: [fx.s1], locale: 'en' });
    expect(hold1.ok).toBe(true);
    if (!hold1.ok) return;

    const hold2 = await holdSeats(fx.db, { userId: 'u-multi', raceDayId: fx.day2, seatIds: [fx.s2], locale: 'en' });
    expect(hold2.ok).toBe(true);
    if (!hold2.ok) return;

    expect((await fx.db.select().from(orders).where(eq(orders.id, hold1.value.orderId)))[0]?.status).toBe('cancelled');
    expect(await fx.db.select().from(seatClaims)).toHaveLength(1);
    expect((await fx.db.select().from(seatClaims))[0]?.orderId).toBe(hold2.value.orderId);

    const hold3 = await holdGeneral(fx.db, { userId: 'u-multi', raceDayId: fx.day2, standId: fx.generalStand, count: 1, locale: 'en' });
    expect(hold3.ok).toBe(true);
    if (!hold3.ok) return;

    expect((await fx.db.select().from(orders).where(eq(orders.id, hold2.value.orderId)))[0]?.status).toBe('cancelled');
    const claims = await fx.db.select().from(seatClaims);
    expect(claims).toHaveLength(1);
    expect(claims[0]?.seatId).toBe(fx.g1);
  });
});
