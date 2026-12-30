import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestDb } from '@/db/testing';
import type { Db } from '@/db/client';
import {
  invoices,
  orders,
  outbox,
  packages,
  packageRaceDays,
  raceDays,
  raceDayStands,
  refunds,
  resaleListings,
  seatClaims,
  tickets,
} from '@/db/schema';
import { getOrderView, startCheckout, cancelRaceDay, createSimulatorGateway } from '@/modules/payments';
import { adminRefundOrder } from '@/modules/admin';
import { holdSeats, extendHold, releaseOrder } from '@/modules/booking';
import { checkIn } from '@/modules/gate';
import { expirePendingOrders, runJobs } from '@/modules/outbox';
import { cancelTicket, createTransfer, listTickets } from '@/modules/tickets';
import { createOutboxHandlers } from '@/modules/mail';
import {
  createResaleListing,
  expireResaleListings,
  getPublicResaleListing,
  holdResaleListing,
  listPublicResaleListings,
  withdrawResaleListing,
} from './index';
import {
  buyReservedTicket,
  RESALE_TEST_SECRET,
  RESALE_TEST_SITE,
  seedResaleWorld,
  startAndSettleOrder,
  type ResaleTestWorld,
} from './resale-test-fixtures';

let db: Db;
let fx: ResaleTestWorld;

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedResaleWorld(db);
});

describe('resale constraints and eligibility', () => {
  it('enforces price cap in app and DB, held RESTRICT, and orders_source_exclusive', async () => {
    const bought = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });
    expect(await createResaleListing(db, { actorId: fx.seller, ticketCode: bought.ticketCodes[0]!, askPriceMinor: 10_001 }))
      .toEqual({ ok: false, error: 'PRICE_ABOVE_ORIGINAL' });
    await db.update(raceDayStands).set({ priceMinor: 20_000 }).where(eq(raceDayStands.raceDayId, fx.raceDayId));
    expect(await createResaleListing(db, { actorId: fx.seller, ticketCode: bought.ticketCodes[0]!, askPriceMinor: 12_000 }))
      .toEqual({ ok: false, error: 'PRICE_ABOVE_ORIGINAL' });
    const listed = await createResaleListing(db, { actorId: fx.seller, ticketCode: bought.ticketCodes[0]!, askPriceMinor: 8_000 });
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    await expect(db.execute(sql`UPDATE resale_listings SET ask_price_minor = 10001 WHERE id = ${listed.value.id}`)).rejects.toThrow();

    const held = await holdResaleListing(db, { buyerId: fx.buyer, listingId: listed.value.id, locale: 'en' });
    expect(held.ok).toBe(true);
    if (!held.ok) return;
    await expect(db.delete(orders).where(eq(orders.id, held.value.order.orderId))).rejects.toThrow();
    const [pkg] = await db.insert(packages).values({
      slug: 'resale-excl-pkg', venueId: fx.venueId, nameEn: 'Pkg', nameJa: 'Pkg', nameVi: 'Pkg', discountBps: 500, status: 'on_sale',
    }).returning();
    await db.insert(packageRaceDays).values([
      { packageId: pkg!.id, raceDayId: fx.raceDayId, venueId: fx.venueId, dayOrder: 1 },
      { packageId: pkg!.id, raceDayId: fx.raceDay2Id, venueId: fx.venueId, dayOrder: 2 },
    ]);
    await expect(db.execute(sql`UPDATE orders SET package_id = ${pkg!.id} WHERE id = ${held.value.order.orderId}`)).rejects.toThrow();
  });

  it('rejects bundle ticket, received gift, pending transfer, and last ticket with active add-ons', async () => {
    const pair = await buyReservedTicket(db, {
      userId: fx.seller, raceDayId: fx.raceDayId,
      seatIds: [fx.finishSeats[0]!, fx.finishSeats[1]!],
      addOns: [{ raceDayAddOnId: fx.parkingRaceDayAddOnId, quantity: 1 }],
    });
    expect((await createResaleListing(db, { actorId: fx.seller, ticketCode: pair.ticketCodes[0]!, askPriceMinor: 9_000 })).ok).toBe(true);
    expect(await createResaleListing(db, { actorId: fx.seller, ticketCode: pair.ticketCodes[1]!, askPriceMinor: 9_000 }))
      .toEqual({ ok: false, error: 'LAST_TICKET_WITH_ADD_ONS' });
    expect(await cancelTicket(db, { userId: fx.seller, ticketCode: pair.ticketCodes[1]!, expectedAmountMinor: 10_000 }))
      .toEqual({ ok: false, error: 'LAST_TICKET_WITH_ADD_ONS' });

    const singleWithAo = await buyReservedTicket(db, {
      userId: fx.buyer, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[2]!],
      addOns: [{ raceDayAddOnId: fx.parkingRaceDayAddOnId, quantity: 1 }],
    });
    expect(await createResaleListing(db, { actorId: fx.buyer, ticketCode: singleWithAo.ticketCodes[0]!, askPriceMinor: 9_000 }))
      .toEqual({ ok: false, error: 'LAST_TICKET_WITH_ADD_ONS' });
    expect((await cancelTicket(db, { userId: fx.buyer, ticketCode: singleWithAo.ticketCodes[0]!, expectedAmountMinor: 6_000 })).ok).toBe(true);

    const giftBuy = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDay2Id, seatIds: [fx.finishSeats[0]!] });
    expect((await createTransfer(db, { actorId: fx.seller, ticketCode: giftBuy.ticketCodes[0]!, toEmail: 'buyer2@example.com', ticketSecret: RESALE_TEST_SECRET })).ok).toBe(true);
    expect(await createResaleListing(db, { actorId: fx.seller, ticketCode: giftBuy.ticketCodes[0]!, askPriceMinor: 9_000 }))
      .toEqual({ ok: false, error: 'TRANSFER_PENDING' });

    const [pkg] = await db.insert(packages).values({
      slug: 'resale-blk-pkg', venueId: fx.venueId, nameEn: 'P', nameJa: 'P', nameVi: 'P', discountBps: 500, status: 'on_sale',
    }).returning();
    await db.update(orders).set({ packageId: pkg!.id }).where(eq(orders.id, giftBuy.orderId));
    expect(await createResaleListing(db, { actorId: fx.seller, ticketCode: giftBuy.ticketCodes[0]!, askPriceMinor: 9_000 }))
      .toEqual({ ok: false, error: 'BUNDLE_RESALE_UNSUPPORTED' });
    await db.execute(sql`UPDATE tickets SET holder_id = ${fx.stranger} WHERE code = ${pair.ticketCodes[1]!}`);
    expect(await createResaleListing(db, { actorId: fx.stranger, ticketCode: pair.ticketCodes[1]!, askPriceMinor: 9_000 }))
      .toEqual({ ok: false, error: 'FORBIDDEN' });
  });
});

describe('resale settlement, privacy, and gate', () => {
  it('runs full atomic resale settle: old QR dies, gate blocks listed, buyer gets new ticket & invoice, seller gets refund', async () => {
    const sold = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });
    const oldCode = sold.ticketCodes[0]!;
    const listed = await createResaleListing(db, { actorId: fx.seller, ticketCode: oldCode, askPriceMinor: 8_000 });
    if (!listed.ok) throw new Error('list failed');
    await db.update(raceDays).set({ gateOpen: true }).where(eq(raceDays.id, fx.raceDayId));
    expect(await checkIn(db, { staffId: fx.gateStaff, raceDayId: fx.raceDayId, gate: 'Main', code: oldCode, ticketSecret: RESALE_TEST_SECRET }))
      .toEqual({ ok: true, value: { status: 'INVALID', reason: 'TICKET_ON_RESALE' } });
    expect(await cancelTicket(db, { userId: fx.seller, ticketCode: oldCode, expectedAmountMinor: 10_000 })).toEqual({ ok: false, error: 'TICKET_ON_RESALE' });
    expect(await createTransfer(db, { actorId: fx.seller, ticketCode: oldCode, toEmail: 'buyer2@example.com', ticketSecret: RESALE_TEST_SECRET })).toMatchObject({ ok: false, error: 'TICKET_ON_RESALE' });
    const sellerTickets = await listTickets(db, fx.seller, { ticketSecret: RESALE_TEST_SECRET });
    expect(sellerTickets[0]?.qrPayload).toBeNull();
    expect(sellerTickets[0]?.activeResaleStatus).toBe('listed');

    const held = await holdResaleListing(db, { buyerId: fx.buyer, listingId: listed.value.id, locale: 'en' });
    if (!held.ok) throw new Error('hold failed');
    expect(held.value.reusedExisting).toBe(false);
    const reused = await holdResaleListing(db, { buyerId: fx.buyer, listingId: listed.value.id, locale: 'en' });
    expect(reused.ok && reused.value.reusedExisting && reused.value.order.orderId === held.value.order.orderId).toBe(true);
    expect(await extendHold(db, { userId: fx.buyer, orderId: held.value.order.orderId })).toEqual({ ok: false, error: 'NOT_FOUND' });
    expect(await withdrawResaleListing(db, { actorId: fx.seller, listingId: listed.value.id })).toEqual({ ok: false, error: 'LISTING_CURRENTLY_HELD' });
    const gw = createSimulatorGateway({ secret: RESALE_TEST_SECRET, siteUrl: RESALE_TEST_SITE });
    expect(await startCheckout(db, { simulator: gw }, {
      userId: fx.buyer, orderCode: held.value.order.code, gateway: 'simulator', locale: 'en',
      returnUrl: `${RESALE_TEST_SITE}/orders/${held.value.order.code}`, addOns: [{ raceDayAddOnId: fx.parkingRaceDayAddOnId, quantity: 1 }],
    })).toEqual({ ok: false, error: 'INVALID_SELECTION' });

    await db.delete(outbox);
    expect((await startAndSettleOrder(db, fx.buyer, held.value.order.orderId, held.value.order.code)).outcome).toBe('PAID');
    expect(await checkIn(db, { staffId: fx.gateStaff, raceDayId: fx.raceDayId, gate: 'Main', code: oldCode, ticketSecret: RESALE_TEST_SECRET }))
      .toEqual({ ok: true, value: { status: 'INVALID', reason: 'TICKET_CANCELLED' } });
    const [newTicket] = await db.select().from(tickets).where(eq(tickets.orderId, held.value.order.orderId));
    expect(newTicket?.code).not.toBe(oldCode);
    expect(newTicket?.holderId).toBe(fx.buyer);
    expect((await checkIn(db, { staffId: fx.gateStaff, raceDayId: fx.raceDayId, gate: 'Main', code: newTicket!.code, ticketSecret: RESALE_TEST_SECRET }))).toMatchObject({ ok: true, value: { status: 'ADMITTED' } });
    await assertSettleAccountingAndCancel(sold.orderId, sold.orderCode, oldCode, listed.value.id, held.value.order.orderId, held.value.order.code, newTicket!.id);
  });
});

async function assertSettleAccountingAndCancel(
  sellerOrderId: number, sellerOrderCode: string, oldCode: string, listingId: number,
  buyerOrderId: number, buyerOrderCode: string, newTicketId: number,
) {
  const [sellerRefund] = await db.select().from(refunds).where(eq(refunds.key, `resale:${listingId}`));
  expect(sellerRefund?.amountMinor).toBe(8_000);
  expect(sellerRefund?.reason).toBe('resale');
  expect((await db.select().from(orders).where(eq(orders.id, sellerOrderId)))[0]?.status).toBe('refunded');
  const [buyerInv] = await db.select().from(invoices).where(eq(invoices.orderId, buyerOrderId));
  const snapText = JSON.stringify(buyerInv!.snapshot);
  expect(snapText).not.toContain('Secret Seller Name');
  expect(snapText).not.toContain('secret-seller@example.com');
  expect(snapText).not.toContain(sellerOrderCode);
  expect(snapText).not.toContain(oldCode);
  const buyerView = await getOrderView(db, { userId: fx.buyer, code: buyerOrderCode });
  expect(buyerView?.resaleListingId).toBe(listingId);
  expect(JSON.stringify(buyerView)).not.toContain('Secret Seller Name');
  expect(JSON.stringify(buyerView)).not.toContain(oldCode);
  expect((await db.select().from(outbox)).map((r) => r.kind).sort()).toEqual(['order_paid_mail', 'resale_sold_mail', 'send_refund']);

  await db.update(tickets).set({ status: 'valid', usedAt: null }).where(eq(tickets.id, newTicketId));
  expect((await cancelRaceDay(db, { id: fx.admin, name: 'A', email: 'a@e.com', emailVerified: true, role: 'admin', locale: 'en' }, { raceDayId: fx.raceDayId, note: 'Weather' })).ok).toBe(true);
  const sellerRefunds = await db.select().from(refunds).where(eq(refunds.orderId, sellerOrderId));
  expect(sellerRefunds).toHaveLength(1);
  expect(sellerRefunds[0]?.amountMinor).toBe(8_000);
  expect((await db.select().from(refunds).where(eq(refunds.orderId, buyerOrderId)))[0]?.amountMinor).toBe(8_000);
}

describe('resale hold releases, admin refund, and expiry', () => {

  it('counts held resale toward 6-ticket limit and releases on switch, releaseOrder, expire, and amount_mismatch', async () => {
    const sellerBuy = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });
    const sellerBuy2 = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[1]!] });
    const l1 = await createResaleListing(db, { actorId: fx.seller, ticketCode: sellerBuy.ticketCodes[0]!, askPriceMinor: 8_000 });
    const l2 = await createResaleListing(db, { actorId: fx.seller, ticketCode: sellerBuy2.ticketCodes[0]!, askPriceMinor: 8_000 });
    if (!l1.ok || !l2.ok) throw new Error('list failed');

    await buyReservedTicket(db, {
      userId: fx.buyer, raceDayId: fx.raceDayId,
      seatIds: fx.finishSeats.slice(2, 7),
    });
    const h1 = await holdResaleListing(db, { buyerId: fx.buyer, listingId: l1.value.id, locale: 'en' });
    expect(h1.ok).toBe(true);
    if (!h1.ok) return;
    const h2 = await holdResaleListing(db, { buyerId: fx.buyer, listingId: l2.value.id, locale: 'en' });
    expect(h2.ok).toBe(true); // replaces h1, releases l1 back to listed
    if (!h2.ok) return;
    const [l1Row] = await db.select().from(resaleListings).where(eq(resaleListings.id, l1.value.id));
    expect(l1Row?.status).toBe('listed');

    // Switching to holdSeats releases h2 cleanly back to listed
    const sw = await holdSeats(db, { userId: fx.buyer, raceDayId: fx.raceDay2Id, seatIds: [fx.finishSeats[0]!], locale: 'en' });
    expect(sw.ok).toBe(true);
    const [l2Row] = await db.select().from(resaleListings).where(eq(resaleListings.id, l2.value.id));
    expect(l2Row?.status).toBe('listed');

    // Amount mismatch releases listing back to listed
    const h3 = await holdResaleListing(db, { buyerId: fx.buyer2, listingId: l1.value.id, locale: 'en' });
    if (!h3.ok) throw new Error('h3 failed');
    const mm = await startAndSettleOrder(db, fx.buyer2, h3.value.order.orderId, h3.value.order.code, { amountMinor: 100 });
    expect(mm.outcome).toBe('REFUNDED');
    expect((await db.select().from(resaleListings).where(eq(resaleListings.id, l1.value.id)))[0]?.status).toBe('listed');

    // releaseOrder and expirePendingOrders release listing
    const h4 = await holdResaleListing(db, { buyerId: fx.buyer2, listingId: l1.value.id, locale: 'en' });
    if (!h4.ok) throw new Error('h4 failed');
    await releaseOrder(db, { userId: fx.buyer2, orderId: h4.value.order.orderId });
    expect((await db.select().from(resaleListings).where(eq(resaleListings.id, l1.value.id)))[0]?.status).toBe('listed');

    const h5 = await holdResaleListing(db, { buyerId: fx.buyer2, listingId: l1.value.id, locale: 'en' });
    if (!h5.ok) throw new Error('h5 failed');
    await db.execute(sql`UPDATE orders SET expires_at = clock_timestamp() - interval '1 minute' WHERE id = ${h5.value.order.orderId}`);
    await expirePendingOrders(db);
    expect((await db.select().from(resaleListings).where(eq(resaleListings.id, l1.value.id)))[0]?.status).toBe('listed');
  });
});

describe('resale admin refund, public filters, and deleted-seller mail', () => {
  it('handles adminRefundOrder, orphan expiry, public filters, and deleted-seller mail safety', async () => {
    const s1 = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });
    const l1 = await createResaleListing(db, { actorId: fx.seller, ticketCode: s1.ticketCodes[0]!, askPriceMinor: 8_000 });
    if (!l1.ok) throw new Error('list failed');
    const refundRes = await adminRefundOrder(
      db,
      { id: fx.admin, name: 'Admin', email: 'admin@example.com', emailVerified: true, role: 'admin', locale: 'en' },
      { orderId: s1.orderId, expectedAmountMinor: 10_000, note: 'Support refund' },
    );
    expect(refundRes.ok).toBe(true);
    expect((await db.select().from(resaleListings).where(eq(resaleListings.id, l1.value.id)))[0]?.status).toBe('cancelled_by_system');

    const s2 = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDay2Id, seatIds: [fx.finishSeats[0]!] });
    const l2 = await createResaleListing(db, { actorId: fx.seller, ticketCode: s2.ticketCodes[0]!, askPriceMinor: 9_000 });
    if (!l2.ok) throw new Error('list2 failed');
    const page = await listPublicResaleListings(db, { viewerIsDemo: false });
    expect(page.items.map((i) => i.id)).toEqual([l2.value.id]);
    expect(JSON.stringify(page.items)).not.toContain('secret-seller');
    expect(await getPublicResaleListing(db, l2.value.id, { viewerIsDemo: true })).toBeNull();

    // Past salesCloseMinutes -> expireResaleListings marks 'expired' and public hides it
    await db.execute(sql`UPDATE race_days SET first_race_at = clock_timestamp() + interval '30 minutes' WHERE id = ${fx.raceDay2Id}`);
    expect(await getPublicResaleListing(db, l2.value.id, { viewerIsDemo: false })).toBeNull();
    expect(await expireResaleListings(db)).toBe(1);
    expect((await db.select().from(resaleListings).where(eq(resaleListings.id, l2.value.id)))[0]?.status).toBe('expired');

    // Outbox resale_sold_mail skips cleanly if seller deleted account
    const sent: string[] = [];
    const handlers = createOutboxHandlers({
      db, mailer: { async send(m) { sent.push(m.to); } },
      gateways: { simulator: createSimulatorGateway({ secret: RESALE_TEST_SECRET, siteUrl: RESALE_TEST_SITE }) },
      siteUrl: RESALE_TEST_SITE, verifySecret: RESALE_TEST_SECRET, authSecret: RESALE_TEST_SECRET,
    });
    await db.delete(outbox);
    await db.insert(outbox).values({ kind: 'resale_sold_mail', payload: { listingId: l2.value.id, adjustmentId: 999999 }, dedupeKey: 'test:rs:gone' });
    await db.execute(sql`UPDATE resale_listings SET seller_user_id = NULL WHERE id = ${l2.value.id}`);
    await runJobs(db, { handlers });
    expect(sent).toEqual([]);
    const claims = await db.select().from(seatClaims).where(eq(seatClaims.orderId, s2.orderId));
    expect(claims).toHaveLength(1);
  });
});
