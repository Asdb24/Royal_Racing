import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { orders, refunds, resaleListings, tickets } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import type { Viewer } from '@/modules/identity';
import { adminCancelResaleListing, createResaleListing, expireResaleListings, holdResaleListing } from './index';
import { buyReservedTicket, seedResaleWorld, startAndSettleOrder, type ResaleTestWorld } from './resale-test-fixtures';

let db: Db;
let fx: ResaleTestWorld;

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedResaleWorld(db);
});
afterEach(() => vi.restoreAllMocks());

async function sell(sellerId: string, ticketCode: string, askPriceMinor: number): Promise<number> {
  const listed = await createResaleListing(db, { actorId: sellerId, ticketCode, askPriceMinor });
  if (!listed.ok) throw new Error(listed.error);
  return listed.value.id;
}

async function hold(buyerId: string, listingId: number) {
  const held = await holdResaleListing(db, { buyerId, listingId, locale: 'en' });
  if (!held.ok) throw new Error(JSON.stringify(held.error));
  return held.value.order;
}

async function buySellerTickets(count: number): Promise<string[]> {
  const bought = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDayId, seatIds: fx.finishSeats.slice(0, count) });
  return bought.ticketCodes;
}

const listingStatus = async (id: number) => (await db.select().from(resaleListings).where(eq(resaleListings.id, id)))[0]?.status;
const orderStatus = async (id: number) => (await db.select().from(orders).where(eq(orders.id, id)))[0]?.status;

describe('closing resale listings', () => {
  it('marks a running hold as cancelled and a lapsed one as expired when staff end the listing', async () => {
    const admin: Viewer = { id: fx.admin, name: 'Real Admin', email: 'admin@example.com', emailVerified: true, role: 'admin', locale: 'en', isDemo: false };
    const [first, second] = await buySellerTickets(2) as [string, string];
    const runningId = await sell(fx.seller, first, 5_000);
    const lapsedId = await sell(fx.seller, second, 5_000);
    const running = await hold(fx.buyer, runningId);
    const lapsed = await hold(fx.buyer2, lapsedId);
    await db.execute(sql`UPDATE orders SET expires_at = now() - interval '1 minute' WHERE id = ${lapsed.orderId}`);

    for (const listingId of [runningId, lapsedId]) {
      expect((await adminCancelResaleListing(db, admin, { listingId, note: 'Reported' })).ok).toBe(true);
    }
    expect([await orderStatus(running.orderId), await orderStatus(lapsed.orderId)]).toEqual(['cancelled', 'expired']);
    expect([await listingStatus(runningId), await listingStatus(lapsedId)]).toEqual(['cancelled_by_system', 'cancelled_by_system']);
  });

  it('closes the other listings when one of them fails', async () => {
    const [first, second] = await buySellerTickets(2) as [string, string];
    const brokenId = await sell(fx.seller, first, 5_000);
    const healthyId = await sell(fx.seller, second, 5_000);
    await db.execute(sql`UPDATE race_days SET first_race_at = now() + interval '5 minutes' WHERE id = ${fx.raceDayId}`);
    await db.execute(sql.raw(`
      CREATE FUNCTION refuse_listing() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.id = ${brokenId} THEN RAISE EXCEPTION 'disk trouble'; END IF; RETURN NEW; END $$;
    `));
    await db.execute(sql`CREATE TRIGGER refuse_listing BEFORE UPDATE ON resale_listings FOR EACH ROW EXECUTE FUNCTION refuse_listing()`);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(await expireResaleListings(db)).toBe(1);
    expect([await listingStatus(brokenId), await listingStatus(healthyId)]).toEqual(['listed', 'expired']);
    expect(logged).toHaveBeenCalledOnce();
  });

  it('lets a buyer sell the ticket on, up to the price they paid themselves', async () => {
    const [code] = await buySellerTickets(1) as [string];
    const firstOrder = await hold(fx.buyer, await sell(fx.seller, code, 8_000));
    await startAndSettleOrder(db, fx.buyer, firstOrder.orderId, firstOrder.code);
    const [ticket] = await db.select({ code: tickets.code }).from(tickets).where(eq(tickets.orderId, firstOrder.orderId));

    expect(await createResaleListing(db, { actorId: fx.buyer, ticketCode: ticket!.code, askPriceMinor: 8_001 }))
      .toEqual({ ok: false, error: 'PRICE_ABOVE_ORIGINAL' });
    const secondOrder = await hold(fx.buyer2, await sell(fx.buyer, ticket!.code, 6_000));
    expect((await startAndSettleOrder(db, fx.buyer2, secondOrder.orderId, secondOrder.code)).outcome).toBe('PAID');

    const refunded = await db.select().from(refunds).where(eq(refunds.orderId, firstOrder.orderId));
    expect(refunded.map((r) => [r.reason, r.amountMinor])).toEqual([['resale', 6_000]]);
    expect([await orderStatus(firstOrder.orderId), await orderStatus(secondOrder.orderId)]).toEqual(['refunded', 'paid']);
  });
});
