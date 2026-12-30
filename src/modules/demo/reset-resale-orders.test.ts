import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { orders, resaleListings, tickets, users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { createResaleListing, holdResaleListing } from '@/modules/resale';
import {
  buyReservedTicket,
  seedResaleWorld,
  startAndSettleOrder,
  type ResaleTestWorld,
} from '@/modules/resale/resale-test-fixtures';
import { deleteNonActiveDemoOrdersBatched } from './reset-delete';
import { runDemoReset } from './index';

const LAST_BUYER = 'u-resale-demo-last-buyer';
const FINAL_BUYER = 'u-resale-demo-final-buyer';
let db: Db;
let fx: ResaleTestWorld;

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedResaleWorld(db);
  await db.insert(users).values(
    [LAST_BUYER, FINAL_BUYER].map((id) => ({
      id, name: 'Late Buyer', email: `${id}@demo.royal-racing.invalid`, emailVerified: true,
      role: 'customer' as const, locale: 'en' as const, isDemo: true, demoKind: 'customer' as const,
      demoExpiresAt: new Date(Date.now() + 86_400_000),
    })),
  );
});

async function listAndHold(sellerId: string, ticketCode: string, buyerId: string, askPriceMinor: number) {
  const listed = await createResaleListing(db, { actorId: sellerId, ticketCode, askPriceMinor });
  if (!listed.ok) throw new Error(listed.error);
  const held = await holdResaleListing(db, { buyerId, listingId: listed.value.id, locale: 'en' });
  if (!held.ok) throw new Error(String(held.error));
  return { listingId: listed.value.id, ...held.value.order };
}

async function listingOf(orderId: number): Promise<number | null | 'deleted'> {
  const [row] = await db.select({ listing: orders.resaleListingId }).from(orders).where(eq(orders.id, orderId));
  return row ? row.listing : 'deleted';
}

/** Unrelated demo orders, so that a seller and a buyer never share one delete batch by luck. */
async function addUnrelatedDemoOrders(count: number, startAt = 1) {
  await db.execute(sql`
    INSERT INTO orders (code, user_id, race_day_id, status, currency, total_minor, locale, expires_at, is_demo)
    SELECT 'RR' || translate(lpad(n::text, 8, '0'), '01', 'AB'), ${LAST_BUYER}, ${fx.raceDay2Id}, 'expired', 'JPY', 0, 'en',
      clock_timestamp() - interval '1 day', true
    FROM generate_series(${startAt}::int, ${startAt + count - 1}::int) AS n
  `);
}

describe('nightly reset and resale orders', () => {
  it('keeps every order of a ticket on its second resale linked while the last buyer is paying', async () => {
    const first = await buyReservedTicket(db, { userId: fx.demoSeller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });
    const second = await listAndHold(fx.demoSeller, first.ticketCodes[0]!, fx.demoBuyer, 8_000);
    expect((await startAndSettleOrder(db, fx.demoBuyer, second.orderId, second.code)).outcome).toBe('PAID');
    const [resold] = await db.select({ code: tickets.code }).from(tickets).where(eq(tickets.orderId, second.orderId));
    const third = await listAndHold(fx.demoBuyer, resold!.code, LAST_BUYER, 7_000);

    expect((await runDemoReset(db, { demoMode: true })).ok).toBe(true);

    expect(await listingOf(second.orderId)).toBe(second.listingId);
    expect(await listingOf(third.orderId)).toBe(third.listingId);
    expect((await startAndSettleOrder(db, LAST_BUYER, third.orderId, third.code)).outcome).toBe('PAID');
  });

  it('keeps a whole chain of three resales while the last buyer is paying, and clears it afterwards', async () => {
    const first = await buyReservedTicket(db, { userId: fx.demoSeller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });
    const chain = [{ orderId: first.orderId, listingId: null as number | null }];
    let sellerId = fx.demoSeller;
    let ticketCode = first.ticketCodes[0]!;
    for (const buyerId of [fx.demoBuyer, LAST_BUYER, FINAL_BUYER]) {
      const held = await listAndHold(sellerId, ticketCode, buyerId, 8_000);
      chain.push({ orderId: held.orderId, listingId: held.listingId });
      if (buyerId === FINAL_BUYER) break;
      expect((await startAndSettleOrder(db, buyerId, held.orderId, held.code)).outcome).toBe('PAID');
      const [bought] = await db.select({ code: tickets.code }).from(tickets).where(eq(tickets.orderId, held.orderId));
      ticketCode = bought!.code;
      sellerId = buyerId;
    }

    expect((await runDemoReset(db, { demoMode: true })).ok).toBe(true);
    for (const link of chain) expect(await listingOf(link.orderId)).toBe(link.listingId);

    await db.execute(sql`UPDATE orders SET expires_at = clock_timestamp() - interval '1 minute' WHERE id = ${chain.at(-1)!.orderId}`);
    expect((await runDemoReset(db, { demoMode: true })).ok).toBe(true);
    expect(await db.select({ id: orders.id }).from(orders)).toEqual([]);
    expect(await db.select({ id: resaleListings.id }).from(resaleListings)).toEqual([]);
  });
});

describe('nightly reset batch boundaries and resale orders', () => {
  it('never leaves a surviving resale order without its listing when the reset stops halfway', async () => {
    await addUnrelatedDemoOrders(60, 1);
    const bought = await buyReservedTicket(db, { userId: fx.demoSeller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });
    await addUnrelatedDemoOrders(60, 61);
    const held = await listAndHold(fx.demoSeller, bought.ticketCodes[0]!, fx.demoBuyer, 8_000);
    await db.execute(sql`UPDATE orders SET expires_at = clock_timestamp() - interval '1 minute' WHERE id = ${held.orderId}`);

    let batches = 0;
    const pass1 = await deleteNonActiveDemoOrdersBatched(db, async () => ++batches <= 1);
    expect(pass1).toEqual({ deletedOrders: 50, leaseLost: true });
    expect(await listingOf(held.orderId)).toBe(held.listingId);
    expect(await listingOf(bought.orderId)).toBeNull();

    batches = 0;
    const pass2 = await deleteNonActiveDemoOrdersBatched(db, async () => ++batches <= 1);
    expect(pass2.leaseLost).toBe(true);
    expect(pass2.deletedOrders).toBe(51);
    expect(await listingOf(bought.orderId)).toBe('deleted');
    expect(await listingOf(held.orderId)).toBe('deleted');
    expect(await db.select({ id: resaleListings.id }).from(resaleListings).where(eq(resaleListings.id, held.listingId))).toEqual([]);

    batches = 0;
    const pass3 = await deleteNonActiveDemoOrdersBatched(db, async () => ++batches <= 5);
    expect(pass3.leaseLost).toBe(false);
    expect(await db.select({ id: orders.id }).from(orders).where(eq(orders.isDemo, true))).toEqual([]);
    expect(await db.select({ id: resaleListings.id }).from(resaleListings)).toEqual([]);
  });

  it('clears a finished resale whose seller and buyer orders are far apart', async () => {
    const bought = await buyReservedTicket(db, { userId: fx.demoSeller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });
    await addUnrelatedDemoOrders(60);
    const held = await listAndHold(fx.demoSeller, bought.ticketCodes[0]!, fx.demoBuyer, 8_000);
    expect((await startAndSettleOrder(db, fx.demoBuyer, held.orderId, held.code)).outcome).toBe('PAID');

    expect((await runDemoReset(db, { demoMode: true })).ok).toBe(true);

    expect(await db.select({ id: orders.id }).from(orders).where(eq(orders.isDemo, true))).toEqual([]);
    expect(await db.select({ id: resaleListings.id }).from(resaleListings)).toEqual([]);
  });
});
