import { describe, expect, it } from 'vitest';
import {
  orderItems,
  orders,
  raceDays,
  resaleListings,
  seats,
  stands,
  tickets,
  users,
  venues,
} from '@/db/schema';
import { createTestDb } from '@/db/testing';
import type { Viewer } from '@/modules/identity';
import { listActiveResaleByOrder } from '@/modules/resale';

const admin: Viewer = { id: 'admin-1', name: 'Admin', email: 'admin@example.com', emailVerified: true, role: 'admin', locale: 'en' };
const customer: Viewer = { id: 'cust-1', name: 'Cust', email: 'cust@example.com', emailVerified: true, role: 'customer', locale: 'en' };
const NOW = new Date('2027-05-01T00:00:00Z');
const LATER = new Date('2027-05-01T01:00:00Z');

async function insertResaleRows(
  db: Awaited<ReturnType<typeof createTestDb>>,
  args: {
    dayId: number;
    standId: number;
    seatIds: number[];
    ticketIds: number[];
    sellerOrderId: number;
    buyerOrderId: number;
  },
) {
  await db.insert(resaleListings).values([
    {
      ticketId: args.ticketIds[0]!, raceDayId: args.dayId, standId: args.standId, seatId: args.seatIds[0]!,
      sellerOrderId: args.sellerOrderId, sellerUserId: 'cust-1', originalPriceMinor: 4000, askPriceMinor: 3500,
      currency: 'JPY', status: 'listed', listedAt: NOW,
    },
    {
      ticketId: args.ticketIds[1]!, raceDayId: args.dayId, standId: args.standId, seatId: args.seatIds[1]!,
      sellerOrderId: args.sellerOrderId, sellerUserId: 'cust-1', originalPriceMinor: 4000, askPriceMinor: 3000,
      currency: 'JPY', status: 'held', heldByOrderId: args.buyerOrderId, holdExpiresAt: LATER, listedAt: NOW,
    },
    {
      ticketId: args.ticketIds[2]!, raceDayId: args.dayId, standId: args.standId, seatId: args.seatIds[2]!,
      sellerOrderId: args.sellerOrderId, sellerUserId: 'cust-1', originalPriceMinor: 4000, askPriceMinor: 2500,
      currency: 'JPY', status: 'sold', soldToOrderId: args.buyerOrderId, soldAt: NOW, resolvedAt: NOW, listedAt: NOW,
    },
    {
      ticketId: args.ticketIds[3]!, raceDayId: args.dayId, standId: args.standId, seatId: args.seatIds[3]!,
      sellerOrderId: args.sellerOrderId, sellerUserId: 'cust-1', originalPriceMinor: 4000, askPriceMinor: 2000,
      currency: 'JPY', status: 'cancelled_by_system', resolvedAt: NOW, listedAt: NOW,
    },
  ]);
}

async function seedOtherSellerOrder(
  db: Awaited<ReturnType<typeof createTestDb>>,
  args: { dayId: number; standId: number },
): Promise<number[]> {
  const otherSeats = await db.insert(seats).values([
    { standId: args.standId, block: 1, row: 'A', number: 5, type: 'standard' },
    { standId: args.standId, block: 1, row: 'A', number: 6, type: 'standard' },
  ]).returning();
  const [otherSellerOrder, otherBuyerOrder] = await db.insert(orders).values([
    {
      code: 'RR2345679B', userId: 'buyer-1', raceDayId: args.dayId, status: 'paid',
      currency: 'JPY', totalMinor: 8000, locale: 'en', expiresAt: LATER,
    },
    {
      code: 'RR2345679C', userId: 'cust-1', raceDayId: args.dayId, status: 'paid',
      currency: 'JPY', totalMinor: 4000, locale: 'en', expiresAt: LATER,
    },
  ]).returning();
  const otherItems = await db.insert(orderItems).values(
    otherSeats.map((s) => ({
      orderId: otherSellerOrder!.id, raceDayId: args.dayId, seatId: s.id, standId: args.standId,
      priceMinor: 4000, currency: 'JPY' as const,
    })),
  ).returning();
  const otherTickets = await db.insert(tickets).values(
    otherSeats.map((s, i) => ({
      code: `T${String(i + 7).repeat(11)}`,
      orderId: otherSellerOrder!.id, orderItemId: otherItems[i]!.id, raceDayId: args.dayId, seatId: s.id,
      holderId: 'buyer-1', status: 'valid' as const,
    })),
  ).returning();
  const otherTicketIds = otherTickets.map((t) => t.id);
  await db.insert(resaleListings).values([
    {
      ticketId: otherTicketIds[0]!, raceDayId: args.dayId, standId: args.standId, seatId: otherSeats[0]!.id,
      sellerOrderId: otherSellerOrder!.id, sellerUserId: 'buyer-1', originalPriceMinor: 4000, askPriceMinor: 3200,
      currency: 'JPY', status: 'listed', listedAt: NOW,
    },
    {
      ticketId: otherTicketIds[1]!, raceDayId: args.dayId, standId: args.standId, seatId: otherSeats[1]!.id,
      sellerOrderId: otherSellerOrder!.id, sellerUserId: 'buyer-1', originalPriceMinor: 4000, askPriceMinor: 2800,
      currency: 'JPY', status: 'held', heldByOrderId: otherBuyerOrder!.id, holdExpiresAt: LATER, listedAt: NOW,
    },
  ]);
  return otherTicketIds;
}

async function seedFixture() {
  const db = await createTestDb();
  await db.insert(users).values([
    { id: 'admin-1', name: 'Admin', email: 'admin@example.com', role: 'admin', emailVerified: true },
    { id: 'cust-1', name: 'Cust', email: 'cust@example.com', role: 'customer', emailVerified: true },
    { id: 'buyer-1', name: 'Buyer', email: 'buyer@example.com', role: 'customer', emailVerified: true },
  ]);
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo', nameEn: 'Tokyo', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
    lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left', disciplines: ['gallop'],
    organiser: 'JRA', status: 'active', sourceUrl: 'https://example.com/tokyo',
  }).returning();
  const [stand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'main', kind: 'reserved', capacity: 10, covered: true, trackView: 'finish',
  }).returning();
  const insertedSeats = await db.insert(seats).values([
    { standId: stand!.id, block: 1, row: 'A', number: 1, type: 'standard' },
    { standId: stand!.id, block: 1, row: 'A', number: 2, type: 'standard' },
    { standId: stand!.id, block: 1, row: 'A', number: 3, type: 'standard' },
    { standId: stand!.id, block: 1, row: 'A', number: 4, type: 'standard' },
  ]).returning();
  const [day] = await db.insert(raceDays).values({
    slug: 'tokyo-2027-05-30', venueId: venue!.id, onDate: '2027-05-30',
    firstRaceAt: new Date('2027-05-30T06:40:00Z'), status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  const [sellerOrder, buyerOrder] = await db.insert(orders).values([
    { code: 'RR23456789', userId: 'cust-1', raceDayId: day!.id, status: 'paid', currency: 'JPY', totalMinor: 16000, locale: 'en', expiresAt: LATER },
    { code: 'RR2345679A', userId: 'buyer-1', raceDayId: day!.id, status: 'paid', currency: 'JPY', totalMinor: 8000, locale: 'en', expiresAt: LATER },
  ]).returning();
  const items = await db.insert(orderItems).values(
    insertedSeats.map((s) => ({
      orderId: sellerOrder!.id, raceDayId: day!.id, seatId: s.id, standId: stand!.id, priceMinor: 4000, currency: 'JPY' as const,
    })),
  ).returning();
  const insertedTickets = await db.insert(tickets).values(
    insertedSeats.map((s, i) => ({
      code: `T${String(i + 2).repeat(11)}`,
      orderId: sellerOrder!.id, orderItemId: items[i]!.id, raceDayId: day!.id, seatId: s.id,
      holderId: 'cust-1', status: 'valid' as const,
    })),
  ).returning();
  const ticketIds = insertedTickets.map((t) => t.id);
  await insertResaleRows(db, {
    dayId: day!.id,
    standId: stand!.id,
    seatIds: insertedSeats.map((s) => s.id),
    ticketIds,
    sellerOrderId: sellerOrder!.id,
    buyerOrderId: buyerOrder!.id,
  });
  const otherTicketIds = await seedOtherSellerOrder(db, {
    dayId: day!.id,
    standId: stand!.id,
  });
  return { db, sellerOrderId: sellerOrder!.id, ticketIds, otherTicketIds };
}

describe('listActiveResaleByOrder', () => {
  it('returns only listed and held resale rows for an admin', async () => {
    const { db, sellerOrderId, ticketIds, otherTicketIds } = await seedFixture();
    const res = await listActiveResaleByOrder(db, admin, sellerOrderId);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.size).toBe(2);
    expect(res.value.get(ticketIds[0]!)).toEqual({ status: 'listed', askPriceMinor: 3500 });
    expect(res.value.get(ticketIds[1]!)).toEqual({ status: 'held', askPriceMinor: 3000 });
    expect(res.value.has(ticketIds[2]!)).toBe(false);
    expect(res.value.has(ticketIds[3]!)).toBe(false);
    expect(res.value.has(otherTicketIds[0]!)).toBe(false);
    expect(res.value.has(otherTicketIds[1]!)).toBe(false);
  });

  it('rejects non-admin and unauthenticated callers', async () => {
    const { db, sellerOrderId } = await seedFixture();
    expect(await listActiveResaleByOrder(db, null, sellerOrderId)).toEqual({ ok: false, error: 'UNAUTHENTICATED' });
    expect(await listActiveResaleByOrder(db, customer, sellerOrderId)).toEqual({ ok: false, error: 'FORBIDDEN' });
  });

  it('returns an empty map for an invalid order id', async () => {
    const { db } = await seedFixture();
    const res = await listActiveResaleByOrder(db, admin, 0);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.size).toBe(0);
  });
});
