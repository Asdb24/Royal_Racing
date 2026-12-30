import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { orders, outbox, payments, raceDays, refunds, resaleListings, tickets, users } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { runDemoReset } from '@/modules/demo';
import { holdSeats } from '@/modules/booking';
import { checkIn } from '@/modules/gate';
import { cancelRaceDay, createSimulatorGateway, settlePayment, startCheckout } from '@/modules/payments';
import { createResaleListing, holdResaleListing, withdrawResaleListing } from './index';
import {
  buyReservedTicket,
  RESALE_TEST_SECRET,
  RESALE_TEST_SITE,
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

function isDeadlockError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; cause?: { code?: unknown } };
  return e.code === '40P01' || e.cause?.code === '40P01';
}

function assertNoDeadlock(results: PromiseSettledResult<unknown>[]): void {
  for (const r of results) {
    if (r.status === 'rejected' && isDeadlockError(r.reason)) {
      throw new Error('Unexpected PostgreSQL deadlock (40P01)');
    }
  }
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

describe('resale PostgreSQL 2-connection hold, withdraw, and gate races', () => {
  it('1. lets only one of two concurrent buyers hold a listing with zero deadlocks', async () => {
    const sold = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });
    const listed = await createResaleListing(db, { actorId: fx.seller, ticketCode: sold.ticketCodes[0]!, askPriceMinor: 8_000 });
    if (!listed.ok) throw new Error('list failed');

    const results = await Promise.allSettled([
      holdResaleListing(db, { buyerId: fx.buyer, listingId: listed.value.id, locale: 'en' }),
      holdResaleListing(db, { buyerId: fx.buyer2, listingId: listed.value.id, locale: 'en' }),
    ]);
    assertNoDeadlock(results);
    const vals = results.map((r) => (r.status === 'fulfilled' ? r.value : null));
    expect(vals.filter((v) => v?.ok === true)).toHaveLength(1);
    expect(vals.filter((v) => v && !v.ok && v.error === 'LISTING_CURRENTLY_HELD')).toHaveLength(1);
  });

  it('2. serializes withdraw against hold cleanly with zero deadlocks', async () => {
    const sold = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });
    const listed = await createResaleListing(db, { actorId: fx.seller, ticketCode: sold.ticketCodes[0]!, askPriceMinor: 8_000 });
    if (!listed.ok) throw new Error('list failed');

    const results = await Promise.allSettled([
      withdrawResaleListing(db, { actorId: fx.seller, listingId: listed.value.id }),
      holdResaleListing(db, { buyerId: fx.buyer, listingId: listed.value.id, locale: 'en' }),
    ]);
    assertNoDeadlock(results);
    const [row] = await db.select().from(resaleListings).where(eq(resaleListings.id, listed.value.id));
    expect(['withdrawn', 'held']).toContain(row?.status);
    const wOk = results[0]!.status === 'fulfilled' && results[0]!.value.ok;
    const hOk = results[1]!.status === 'fulfilled' && results[1]!.value.ok;
    expect(wOk && hOk).toBe(false);
    expect(wOk || hOk).toBe(true);
  });

  it('3. serializes gate check-in against creating a listing with zero deadlocks', async () => {
    const sold = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });
    await db.execute(sql`UPDATE race_days SET gate_open = true WHERE id = ${fx.raceDayId}`);
    const code = sold.ticketCodes[0]!;

    const results = await Promise.allSettled([
      checkIn(db, { staffId: fx.gateStaff, raceDayId: fx.raceDayId, gate: 'Main', code, ticketSecret: RESALE_TEST_SECRET }),
      createResaleListing(db, { actorId: fx.seller, ticketCode: code, askPriceMinor: 8_000 }),
    ]);
    assertNoDeadlock(results);
    const admitted = results[0]!.status === 'fulfilled' && results[0]!.value.ok && results[0]!.value.value.status === 'ADMITTED';
    const listed = results[1]!.status === 'fulfilled' && results[1]!.value.ok;
    expect(admitted && listed).toBe(false);
    expect(admitted || listed).toBe(true);
    const [t] = await db.select().from(tickets).where(eq(tickets.code, code));
    expect(admitted ? t?.status === 'used' : t?.status === 'valid').toBe(true);
  });
});

describe('resale PostgreSQL 2-connection cancel race', () => {
  it('4. serializes race day cancel against resale settlement with zero double refund', async () => {
    const sold = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });
    const listed = await createResaleListing(db, { actorId: fx.seller, ticketCode: sold.ticketCodes[0]!, askPriceMinor: 8_000 });
    if (!listed.ok) throw new Error('list failed');
    const held = await holdResaleListing(db, { buyerId: fx.buyer, listingId: listed.value.id, locale: 'en' });
    if (!held.ok) throw new Error('hold failed');

    const gw = createSimulatorGateway({ secret: RESALE_TEST_SECRET, siteUrl: RESALE_TEST_SITE });
    await startCheckout(db, { simulator: gw }, {
      userId: fx.buyer, orderCode: held.value.order.code, gateway: 'simulator', locale: 'en',
      returnUrl: `${RESALE_TEST_SITE}/orders/${held.value.order.code}`,
    });
    const [pay] = await db.select().from(payments).where(eq(payments.orderId, held.value.order.orderId));

    const results = await Promise.allSettled([
      cancelRaceDay(db, { id: fx.admin, name: 'Admin', email: 'admin@example.com', emailVerified: true, role: 'admin', locale: 'en' }, { raceDayId: fx.raceDayId, note: 'Storm' }),
      settlePayment(db, {
        gateway: 'simulator', eventId: `evt-race-cancel-${pay!.id}`, gatewayRef: pay!.gatewayRef,
        type: 'succeeded', chargeRef: `chg-rc-${pay!.id}`, amountMinor: held.value.order.totalMinor,
        currency: 'JPY', paidAt: new Date(),
      }),
    ]);
    assertNoDeadlock(results);
    expect(results[0]!.status).toBe('fulfilled');
    expect(results[1]!.status).toBe('fulfilled');
    if (results[0]!.status !== 'fulfilled' || results[1]!.status !== 'fulfilled') return;
    expect(results[0]!.value.ok).toBe(true);
    expect(['PAID', 'REFUNDED']).toContain(results[1]!.value);
    const [day] = await db.select().from(raceDays).where(eq(raceDays.id, fx.raceDayId));
    expect(day?.status).toBe('cancelled');
    const sellerSum = (await db.select().from(refunds).where(eq(refunds.orderId, sold.orderId))).reduce((s, r) => s + r.amountMinor, 0);
    const buyerSum = (await db.select().from(refunds).where(eq(refunds.orderId, held.value.order.orderId))).reduce((s, r) => s + r.amountMinor, 0);
    expect(buyerSum).toBe(held.value.order.totalMinor);
    expect(sellerSum).toBe(results[1]!.value === 'PAID' ? 8_000 : sold.totalMinor);
  });
});

describe('resale PostgreSQL account deletion during a hold', () => {
  it('5. cancels the listing when the seller deletes their account, closes their own checkout and refunds the buyer', async () => {
    const s1 = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });
    const l1 = await createResaleListing(db, { actorId: fx.seller, ticketCode: s1.ticketCodes[0]!, askPriceMinor: 8_000 });
    if (!l1.ok) throw new Error('l1 failed');
    const h1 = await holdResaleListing(db, { buyerId: fx.buyer, listingId: l1.value.id, locale: 'en' });
    if (!h1.ok) throw new Error('h1 failed');
    const gw = createSimulatorGateway({ secret: RESALE_TEST_SECRET, siteUrl: RESALE_TEST_SITE });
    await startCheckout(db, { simulator: gw }, {
      userId: fx.buyer, orderCode: h1.value.order.code, gateway: 'simulator', locale: 'en',
      returnUrl: `${RESALE_TEST_SITE}/orders/${h1.value.order.code}`,
    });

    // The seller also has a checkout of their own open; its payment page must be closed with the account.
    const own = await holdSeats(db, { userId: fx.seller, raceDayId: fx.raceDay2Id, seatIds: [fx.finishSeats[1]!], locale: 'en' });
    if (!own.ok) throw new Error('own hold failed');
    await startCheckout(db, { simulator: gw }, {
      userId: fx.seller, orderCode: own.value.code, gateway: 'simulator', locale: 'en',
      returnUrl: `${RESALE_TEST_SITE}/orders/${own.value.code}`,
    });
    const [ownPay] = await db.select().from(payments).where(eq(payments.orderId, own.value.orderId));
    const [buyerPay] = await db.select().from(payments).where(eq(payments.orderId, h1.value.order.orderId));

    await db.delete(users).where(eq(users.id, fx.seller));
    const [afterSellerDel] = await db.select().from(resaleListings).where(eq(resaleListings.id, l1.value.id));
    expect(afterSellerDel?.sellerUserId).toBeNull();
    expect(afterSellerDel?.status).toBe('cancelled_by_system');
    const expJobs = await db.select().from(outbox).where(eq(outbox.kind, 'expire_payment'));
    expect(expJobs.map((job) => (job.payload as { paymentId: number }).paymentId)).toEqual([ownPay!.id]);

    // The buyer was still on the payment page: the money goes straight back.
    const buyerOutcome = await settlePayment(db, {
      gateway: 'simulator', eventId: 'evt-seller-gone', gatewayRef: buyerPay!.gatewayRef,
      type: 'succeeded', chargeRef: 'chg-seller-gone', amountMinor: h1.value.order.totalMinor,
      currency: 'JPY', paidAt: new Date(),
    });
    expect(buyerOutcome).toBe('REFUNDED');
    const [buyerRefund] = await db.select().from(refunds).where(eq(refunds.orderId, h1.value.order.orderId));
    expect(buyerRefund?.amountMinor).toBe(h1.value.order.totalMinor);
  });

  it('5a. puts the listing back on sale when the buyer deletes their account during the hold', async () => {
    const s2 = await buyReservedTicket(db, { userId: fx.stranger, raceDayId: fx.raceDay2Id, seatIds: [fx.finishSeats[0]!] });
    const l2 = await createResaleListing(db, { actorId: fx.stranger, ticketCode: s2.ticketCodes[0]!, askPriceMinor: 8_000 });
    if (!l2.ok) throw new Error('l2 failed');
    const h2 = await holdResaleListing(db, { buyerId: fx.buyer2, listingId: l2.value.id, locale: 'en' });
    if (!h2.ok) throw new Error('h2 failed');

    await db.delete(users).where(eq(users.id, fx.buyer2));
    const [afterBuyerDel] = await db.select().from(resaleListings).where(eq(resaleListings.id, l2.value.id));
    expect(afterBuyerDel?.status).toBe('listed');
    expect(afterBuyerDel?.heldByOrderId).toBeNull();
  });
});

describe('resale PostgreSQL 2-connection multi-ticket race', () => {
  it('6. settles two listings of one multi-ticket order concurrently with zero deadlocks', async () => {
    const pair = await buyReservedTicket(db, {
      userId: fx.seller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!, fx.finishSeats[1]!],
    });
    const l1 = await createResaleListing(db, { actorId: fx.seller, ticketCode: pair.ticketCodes[0]!, askPriceMinor: 8_000 });
    const l2 = await createResaleListing(db, { actorId: fx.seller, ticketCode: pair.ticketCodes[1]!, askPriceMinor: 9_000 });
    if (!l1.ok || !l2.ok) throw new Error('list failed');
    const h1 = await holdResaleListing(db, { buyerId: fx.buyer, listingId: l1.value.id, locale: 'en' });
    const h2 = await holdResaleListing(db, { buyerId: fx.buyer2, listingId: l2.value.id, locale: 'en' });
    if (!h1.ok || !h2.ok) throw new Error('hold failed');

    const results = await Promise.allSettled([
      startAndSettleOrder(db, fx.buyer, h1.value.order.orderId, h1.value.order.code),
      startAndSettleOrder(db, fx.buyer2, h2.value.order.orderId, h2.value.order.code),
    ]);
    assertNoDeadlock(results);
    expect(results.every((r) => r.status === 'fulfilled' && r.value.outcome === 'PAID')).toBe(true);
    const sellerRefunds = await db.select().from(refunds).where(eq(refunds.orderId, pair.orderId));
    expect(sellerRefunds).toHaveLength(2);
    expect(sellerRefunds.reduce((s, r) => s + r.amountMinor, 0)).toBe(17_000);
    expect((await db.select().from(orders).where(eq(orders.id, pair.orderId)))[0]?.status).toBe('refunded');
  });
});

async function assertSellerDeleteRaceOutcome(
  target: Db,
  listingId: number,
  sellerOrderId: number,
  buyerOrderId: number,
  buyerTotalMinor: number,
  settleRes: PromiseSettledResult<{ outcome: string }>,
): Promise<void> {
  const [rl] = await target.select().from(resaleListings).where(eq(resaleListings.id, listingId));
  expect(rl?.sellerUserId).toBeNull();
  const buyerTickets = await target.select().from(tickets).where(eq(tickets.orderId, buyerOrderId));
  if (settleRes.status === 'fulfilled') {
    expect(['PAID', 'REFUNDED']).toContain(settleRes.value.outcome);
    if (settleRes.value.outcome === 'PAID') {
      expect(rl?.status).toBe('sold');
      const sellerRefunds = await target.select().from(refunds).where(eq(refunds.orderId, sellerOrderId));
      expect(sellerRefunds).toHaveLength(1);
      expect(sellerRefunds[0]?.amountMinor).toBe(8_000);
      expect(buyerTickets).toHaveLength(1);
      expect(buyerTickets[0]?.status).toBe('valid');
    } else {
      expect(rl?.status).toBe('cancelled_by_system');
      const buyerRefunds = await target.select().from(refunds).where(eq(refunds.orderId, buyerOrderId));
      expect(buyerRefunds).toHaveLength(1);
      expect(buyerRefunds[0]?.amountMinor).toBe(buyerTotalMinor);
      expect(buyerTickets).toHaveLength(0);
    }
    return;
  }
  expect(settleRes.reason).toBeInstanceOf(Error);
  expect((settleRes.reason as Error).message).toBe('startCheckout failed: EXPIRED');
  expect(rl?.status).toBe('cancelled_by_system');
  expect(await target.select().from(payments).where(eq(payments.orderId, buyerOrderId))).toHaveLength(0);
  expect(buyerTickets).toHaveLength(0);
}

describe('resale PostgreSQL 2-connection gate-vs-settle and delete-vs-settle races', () => {
  it('3b. refuses old code at gate concurrently with resale settlement and zero deadlocks', async () => {
    const sold = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });
    const oldCode = sold.ticketCodes[0]!;
    const listed = await createResaleListing(db, { actorId: fx.seller, ticketCode: oldCode, askPriceMinor: 8_000 });
    if (!listed.ok) throw new Error('list failed');
    const held = await holdResaleListing(db, { buyerId: fx.buyer, listingId: listed.value.id, locale: 'en' });
    if (!held.ok) throw new Error('hold failed');
    await db.execute(sql`UPDATE race_days SET gate_open = true WHERE id = ${fx.raceDayId}`);

    const results = await Promise.allSettled([
      checkIn(db, { staffId: fx.gateStaff, raceDayId: fx.raceDayId, gate: 'Main', code: oldCode, ticketSecret: RESALE_TEST_SECRET }),
      startAndSettleOrder(db, fx.buyer, held.value.order.orderId, held.value.order.code),
    ]);
    assertNoDeadlock(results);
    expect(results[0]!.status).toBe('fulfilled');
    expect(results[1]!.status).toBe('fulfilled');
    if (results[0]!.status !== 'fulfilled' || results[1]!.status !== 'fulfilled') return;
    expect(results[0]!.value.ok).toBe(true);
    if (!results[0]!.value.ok) return;
    expect(results[0]!.value.value.status).toBe('INVALID');
    if (results[0]!.value.value.status === 'INVALID') {
      expect(['TICKET_ON_RESALE', 'TICKET_CANCELLED']).toContain(results[0]!.value.value.reason);
    }
    expect(results[1]!.value.outcome).toBe('PAID');
    const [rl] = await db.select().from(resaleListings).where(eq(resaleListings.id, listed.value.id));
    expect(rl?.status).toBe('sold');
    const [oldTicket] = await db.select().from(tickets).where(eq(tickets.code, oldCode));
    expect(oldTicket?.status).toBe('cancelled');
    const buyerTickets = await db.select().from(tickets).where(eq(tickets.orderId, held.value.order.orderId));
    expect(buyerTickets).toHaveLength(1);
    expect(buyerTickets[0]?.status).toBe('valid');
  });

  it('5b. runs concurrent seller deletion against resale settlement with zero deadlocks', async () => {
    const sold = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });
    const listed = await createResaleListing(db, { actorId: fx.seller, ticketCode: sold.ticketCodes[0]!, askPriceMinor: 8_000 });
    if (!listed.ok) throw new Error('list failed');
    const held = await holdResaleListing(db, { buyerId: fx.buyer, listingId: listed.value.id, locale: 'en' });
    if (!held.ok) throw new Error('hold failed');

    const results = await Promise.allSettled([
      db.delete(users).where(eq(users.id, fx.seller)),
      startAndSettleOrder(db, fx.buyer, held.value.order.orderId, held.value.order.code),
    ]);
    assertNoDeadlock(results);
    expect(results[0]!.status).toBe('fulfilled');
    await assertSellerDeleteRaceOutcome(db, listed.value.id, sold.orderId, held.value.order.orderId, held.value.order.totalMinor, results[1]!);
  });
});

describe('resale PostgreSQL 2-connection late-pay and demo reset races', () => {

  it('7. refunds a late payment and tells the buyer the ticket is gone, without disturbing a new buyer hold', async () => {
    const sold = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });
    const listed = await createResaleListing(db, { actorId: fx.seller, ticketCode: sold.ticketCodes[0]!, askPriceMinor: 8_000 });
    if (!listed.ok) throw new Error('list failed');
    const h1 = await holdResaleListing(db, { buyerId: fx.buyer, listingId: listed.value.id, locale: 'en' });
    if (!h1.ok) throw new Error('h1 failed');

    const gw = createSimulatorGateway({ secret: RESALE_TEST_SECRET, siteUrl: RESALE_TEST_SITE });
    await startCheckout(db, { simulator: gw }, {
      userId: fx.buyer, orderCode: h1.value.order.code, gateway: 'simulator', locale: 'en',
      returnUrl: `${RESALE_TEST_SITE}/orders/${h1.value.order.code}`,
    });
    const [pay1] = await db.select().from(payments).where(eq(payments.orderId, h1.value.order.orderId));
    await db.execute(sql`UPDATE resale_listings SET hold_expires_at = clock_timestamp() - interval '2 minutes' WHERE id = ${listed.value.id}`);
    await db.execute(sql`UPDATE orders SET expires_at = clock_timestamp() - interval '2 minutes' WHERE id = ${h1.value.order.orderId}`);

    const h2 = await holdResaleListing(db, { buyerId: fx.buyer2, listingId: listed.value.id, locale: 'en' });
    if (!h2.ok) throw new Error('h2 failed');
    const lateOutcome = await settlePayment(db, {
      gateway: 'simulator', eventId: `evt-late-${pay1!.id}`, gatewayRef: pay1!.gatewayRef,
      type: 'succeeded', chargeRef: `chg-late-${pay1!.id}`, amountMinor: h1.value.order.totalMinor,
      currency: 'JPY', paidAt: new Date(),
    });
    expect(lateOutcome).toBe('REFUNDED');
    const [ref1] = await db.select().from(refunds).where(eq(refunds.orderId, h1.value.order.orderId));
    expect(ref1?.reason).toBe('late_payment');
    const [lateMail] = await db.select().from(outbox).where(eq(outbox.kind, 'late_refund_mail'));
    expect((lateMail?.payload as { reason?: string }).reason).toBe('resale_unavailable');
    const [cur] = await db.select().from(resaleListings).where(eq(resaleListings.id, listed.value.id));
    expect(cur?.heldByOrderId).toBe(h2.value.order.orderId);
    expect(cur?.status).toBe('held');
  });

  it('8. runs runDemoReset concurrently with active demo resale hold/settle without deadlocks or loss', async () => {
    const demoBuy = await buyReservedTicket(db, { userId: fx.demoSeller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });
    const listed = await createResaleListing(db, { actorId: fx.demoSeller, ticketCode: demoBuy.ticketCodes[0]!, askPriceMinor: 8_000 });
    if (!listed.ok) throw new Error('demo list failed');
    const held = await holdResaleListing(db, { buyerId: fx.demoBuyer, listingId: listed.value.id, locale: 'en' });
    if (!held.ok) throw new Error('demo hold failed');
    await db.execute(sql`UPDATE users SET demo_expires_at = clock_timestamp() - interval '1 hour' WHERE id = ${fx.demoSeller}`);

    const results = await Promise.allSettled([
      runDemoReset(db, { demoMode: true }),
      startAndSettleOrder(db, fx.demoBuyer, held.value.order.orderId, held.value.order.code),
    ]);
    assertNoDeadlock(results);
    expect(results[0]).toMatchObject({ status: 'fulfilled', value: { ok: true } });
    // Settlement always succeeds because pending demo orders are protected during reset.
    // Once settled, runDemoReset may either finish before the sale (leaving listing sold with refund + buyer ticket)
    // or wipe the expired seller's settled listing, refund, and buyer tickets together.
    expect(results[1]).toMatchObject({ status: 'fulfilled', value: { outcome: 'PAID' } });
    const [listing] = await db.select().from(resaleListings).where(eq(resaleListings.id, listed.value.id));
    const sellerRefunds = await db.select().from(refunds).where(eq(refunds.orderId, demoBuy.orderId));
    const buyerTickets = await db.select().from(tickets).where(eq(tickets.orderId, held.value.order.orderId));
    if (listing) {
      expect(listing.status).toBe('sold');
      expect(sellerRefunds).toHaveLength(1);
      expect(buyerTickets).toHaveLength(1);
      expect(buyerTickets[0]?.status).toBe('valid');
    } else {
      expect(sellerRefunds).toHaveLength(0);
      expect(buyerTickets).toHaveLength(0);
    }
  });
});
