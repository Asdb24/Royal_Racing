import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import {
  invoices,
  orders,
  outbox,
  packages,
  packageRaceDays,
  raceDays,
  refunds,
  resaleListings,
  seatClaims,
  tickets,
} from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { adminRefundOrder } from '@/modules/admin';
import { expirePendingOrders } from '@/modules/outbox';
import { cancelRaceDay } from '@/modules/payments';
import {
  createResaleListing,
  expireResaleListings,
  getPublicResaleListing,
  holdResaleListing,
  listPublicResaleListings,
} from './index';
import {
  buyReservedTicket,
  seedResaleWorld,
  startAndSettleOrder,
  type ResaleTestWorld,
} from './resale-test-fixtures';

let pgDb: PgTestDb | undefined;
let db: Db;
let fx: ResaleTestWorld;

async function truncateResaleWorld(target: Db): Promise<void> {
  // audit_logs and invoices reject TRUNCATE/DELETE via triggers, so turn user triggers off inside one transaction.
  await target.transaction(async (tx) => {
    await tx.execute(sql`ALTER TABLE audit_logs DISABLE TRIGGER USER`);
    await tx.execute(sql`ALTER TABLE invoices DISABLE TRIGGER USER`);
    await tx.execute(sql`
      TRUNCATE TABLE
        resale_listings, outbox, refunds, invoices, tickets, ticket_transfers,
        payment_events, payments, order_add_ons, order_items, seat_claims,
        waitlist_entries, orders, lottery_entries, lotteries, package_race_days,
        packages, race_day_add_ons, add_ons, race_day_stands, races, race_days,
        race_series, seats, stands, venues, sessions, accounts, verifications, users, audit_logs
      RESTART IDENTITY CASCADE
    `);
    await tx.execute(sql`ALTER TABLE invoices ENABLE TRIGGER USER`);
    await tx.execute(sql`ALTER TABLE audit_logs ENABLE TRIGGER USER`);
  });
}

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

afterAll(async () => {
  if (pgDb) await pgDb.drop();
});

beforeEach(async () => {
  await truncateResaleWorld(db);
  fx = await seedResaleWorld(db);
});

describe('resale PostgreSQL constraints and atomic settlement', () => {
  it('enforces price cap, held_by_order_id ON DELETE RESTRICT, and orders_source_exclusive', async () => {
    const bought = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });
    const listed = await createResaleListing(db, { actorId: fx.seller, ticketCode: bought.ticketCodes[0]!, askPriceMinor: 8_000 });
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;

    await expect(
      db.execute(sql`UPDATE resale_listings SET ask_price_minor = 10001 WHERE id = ${listed.value.id}`),
    ).rejects.toThrow();

    const held = await holdResaleListing(db, { buyerId: fx.buyer, listingId: listed.value.id, locale: 'en' });
    expect(held.ok).toBe(true);
    if (!held.ok) return;

    await expect(db.delete(orders).where(eq(orders.id, held.value.order.orderId))).rejects.toThrow();

    const [pkg] = await db.insert(packages).values({
      slug: 'pg-excl-pkg', venueId: fx.venueId, nameEn: 'Pkg', nameJa: 'Pkg', nameVi: 'Pkg', discountBps: 500, status: 'on_sale',
    }).returning();
    await db.insert(packageRaceDays).values([
      { packageId: pkg!.id, raceDayId: fx.raceDayId, venueId: fx.venueId, dayOrder: 1 },
      { packageId: pkg!.id, raceDayId: fx.raceDay2Id, venueId: fx.venueId, dayOrder: 2 },
    ]);
    await expect(
      db.execute(sql`UPDATE orders SET package_id = ${pkg!.id} WHERE id = ${held.value.order.orderId}`),
    ).rejects.toThrow();
  });

  it('settles atomically: cancels old ticket, issues new code, moves claim, refunds seller, writes invoice & adjustment', async () => {
    const sold = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });
    const oldCode = sold.ticketCodes[0]!;
    const listed = await createResaleListing(db, { actorId: fx.seller, ticketCode: oldCode, askPriceMinor: 8_000 });
    if (!listed.ok) throw new Error('listing failed');
    const held = await holdResaleListing(db, { buyerId: fx.buyer, listingId: listed.value.id, locale: 'en' });
    if (!held.ok) throw new Error('hold failed');

    const settled = await startAndSettleOrder(db, fx.buyer, held.value.order.orderId, held.value.order.code);
    expect(settled.outcome).toBe('PAID');

    const [oldTicket] = await db.select().from(tickets).where(eq(tickets.code, oldCode));
    const [newTicket] = await db.select().from(tickets).where(eq(tickets.orderId, held.value.order.orderId));
    expect(oldTicket?.status).toBe('cancelled');
    expect(newTicket?.status).toBe('valid');
    expect(newTicket?.code).not.toBe(oldCode);
    expect(newTicket?.holderId).toBe(fx.buyer);

    const [claim] = await db.select().from(seatClaims).where(eq(seatClaims.seatId, fx.finishSeats[0]!));
    expect(claim?.orderId).toBe(held.value.order.orderId);
    expect(claim?.userId).toBe(fx.buyer);
    expect(claim?.state).toBe('sold');

    const [sellerRefund] = await db.select().from(refunds).where(eq(refunds.key, `resale:${listed.value.id}`));
    expect(sellerRefund?.amountMinor).toBe(8_000);
    expect(sellerRefund?.reason).toBe('resale');
    const [sellerOrder] = await db.select().from(orders).where(eq(orders.id, sold.orderId));
    expect(sellerOrder?.status).toBe('refunded');

    expect(await db.select().from(invoices).where(eq(invoices.orderId, held.value.order.orderId))).toHaveLength(1);
    const sellerAdj = await db.select().from(invoices).where(sql`${invoices.orderId} = ${sold.orderId} AND ${invoices.kind} = 'adjustment'`);
    expect(sellerAdj).toHaveLength(1);
    const outboxKinds = (await db.select({ kind: outbox.kind }).from(outbox)).map((r) => r.kind).sort();
    // One paid mail for the seller's own purchase, one for the buyer.
    expect(outboxKinds).toEqual(['order_paid_mail', 'order_paid_mail', 'resale_sold_mail', 'send_refund']);
  });
});

describe('resale PostgreSQL lifecycle cleanup and race day cancel', () => {
  it('handles discount race day cancel without paying extra to seller', async () => {
    const sold = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });
    const listed = await createResaleListing(db, { actorId: fx.seller, ticketCode: sold.ticketCodes[0]!, askPriceMinor: 7_500 });
    if (!listed.ok) throw new Error('listing failed');
    const held = await holdResaleListing(db, { buyerId: fx.buyer, listingId: listed.value.id, locale: 'en' });
    if (!held.ok) throw new Error('hold failed');
    await startAndSettleOrder(db, fx.buyer, held.value.order.orderId, held.value.order.code);

    const res = await cancelRaceDay(
      db,
      { id: fx.admin, name: 'Admin', email: 'admin@example.com', emailVerified: true, role: 'admin', locale: 'en' },
      { raceDayId: fx.raceDayId, note: 'Track flooded' },
    );
    expect(res.ok).toBe(true);
    const buyerRefunds = await db.select().from(refunds).where(eq(refunds.orderId, held.value.order.orderId));
    const sellerRefunds = await db.select().from(refunds).where(eq(refunds.orderId, sold.orderId));
    expect(buyerRefunds.reduce((sum, r) => sum + r.amountMinor, 0)).toBe(7_500);
    expect(sellerRefunds.reduce((sum, r) => sum + r.amountMinor, 0)).toBe(7_500);
  });

  it('cancels open listing on adminRefundOrder, releases on expirePendingOrders, and cleans orphan holds', async () => {
    const s1 = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });
    const l1 = await createResaleListing(db, { actorId: fx.seller, ticketCode: s1.ticketCodes[0]!, askPriceMinor: 8_000 });
    if (!l1.ok) throw new Error('l1 failed');
    const adminRef = await adminRefundOrder(
      db,
      { id: fx.admin, name: 'Admin', email: 'admin@example.com', emailVerified: true, role: 'admin', locale: 'en' },
      { orderId: s1.orderId, expectedAmountMinor: 10_000, note: 'Manual refund' },
    );
    expect(adminRef.ok).toBe(true);
    expect((await db.select().from(resaleListings).where(eq(resaleListings.id, l1.value.id)))[0]?.status).toBe('cancelled_by_system');

    const s2 = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDay2Id, seatIds: [fx.finishSeats[0]!] });
    const l2 = await createResaleListing(db, { actorId: fx.seller, ticketCode: s2.ticketCodes[0]!, askPriceMinor: 9_000 });
    if (!l2.ok) throw new Error('l2 failed');
    const held = await holdResaleListing(db, { buyerId: fx.buyer, listingId: l2.value.id, locale: 'en' });
    if (!held.ok) throw new Error('hold failed');

    await db.execute(sql`UPDATE orders SET expires_at = clock_timestamp() - interval '2 minutes' WHERE id = ${held.value.order.orderId}`);
    await expirePendingOrders(db);
    expect((await db.select().from(resaleListings).where(eq(resaleListings.id, l2.value.id)))[0]?.status).toBe('listed');

    // Public filters exclude past salesCloseMinutes and opposite realm
    expect((await listPublicResaleListings(db, { raceDayId: fx.raceDay2Id, sort: 'price_asc', viewerIsDemo: false })).items.map((i) => i.id)).toEqual([l2.value.id]);
    expect(await getPublicResaleListing(db, l2.value.id, { viewerIsDemo: true })).toBeNull();

    // Orphan held past salesCloseMinutes expires cleanly
    const held2 = await holdResaleListing(db, { buyerId: fx.buyer, listingId: l2.value.id, locale: 'en' });
    if (!held2.ok) throw new Error('hold2 failed');
    await db.execute(sql`UPDATE resale_listings SET hold_expires_at = clock_timestamp() - interval '5 minutes' WHERE id = ${l2.value.id}`);
    await db.update(raceDays).set({ firstRaceAt: new Date(Date.now() + 10 * 60_000) }).where(eq(raceDays.id, fx.raceDay2Id));
    expect(await expireResaleListings(db)).toBe(1);
    expect((await db.select().from(resaleListings).where(eq(resaleListings.id, l2.value.id)))[0]?.status).toBe('expired');
  });
});
