import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { lotteries, lotteryEntries, orders, outbox, raceDays, refunds, tickets, users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { adminCancelRaceDay } from '@/modules/admin';
import { extendHold, getRaceDayAvailability, holdSeats } from '@/modules/booking';
import { expirePendingOrders, findCancelledRaceDaysNeedingRefund } from '@/modules/outbox';
import { createSimulatorGateway, settlePayment, startCheckout } from '@/modules/payments';
import {
  createLottery,
  drawLottery,
  finalizeExpiredLotteries,
  getBallotProof,
  holdBallotGeneral,
  holdBallotSeats,
  submitBallotEntry,
  verifyBallotProof,
} from './index';
import {
  dbNow,
  insertOpenPayment,
  seedBallotWorld,
  shiftLotteryPastClose,
  TEST_BALLOT_SECRET,
  type BallotTestWorld,
} from './ballot-test-fixtures';

let db: Db;
let fx: BallotTestWorld;

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedBallotWorld(db);
});

async function setupDrawnLottery() {
  const now = await dbNow(db);
  const created = await createLottery(db, fx.admin, {
    raceDayId: fx.raceDayId,
    registrationOpensAt: new Date(now.getTime() - 60_000),
    registrationClosesAt: new Date(now.getTime() + 3_600_000),
  }, { masterSecret: TEST_BALLOT_SECRET });
  if (!created.ok) throw new Error('create failed');
  const lotteryId = created.value.lotteryId;
  const e1 = await submitBallotEntry(db, { userId: fx.users[0]!, lotteryId, standId: fx.finishStandId, quantity: 2 });
  const e2 = await submitBallotEntry(db, { userId: fx.users[1]!, lotteryId, standId: fx.standingStandId, quantity: 2 });
  if (!e1.ok || !e2.ok) throw new Error('entry failed');
  await shiftLotteryPastClose(db, lotteryId);
  const drawn = await drawLottery(db, fx.admin, lotteryId, { masterSecrets: [TEST_BALLOT_SECRET] });
  if (!drawn.ok) throw new Error('draw failed');
  return { lotteryId, e1Id: e1.value.entryId, e2Id: e2.value.entryId };
}

async function testHoldChecksPartialClaimAndExtendCap() {
  const { lotteryId, e1Id, e2Id } = await setupDrawnLottery();

  expect(await holdBallotSeats(db, { userId: fx.users[1]!, entryId: e1Id, seatIds: [fx.finishSeats[0]!], locale: 'en' })).toEqual({ ok: false, error: { code: 'BALLOT_ENTRY_INVALID' } });
  expect(await holdBallotSeats(db, { userId: fx.users[0]!, entryId: e1Id, seatIds: [fx.standingSeats[0]!], locale: 'en' })).toEqual({ ok: false, error: { code: 'BALLOT_WRONG_STAND' } });
  expect(await holdBallotSeats(db, { userId: fx.users[0]!, entryId: e1Id, seatIds: fx.finishSeats.slice(0, 3), locale: 'en' })).toEqual({ ok: false, error: { code: 'BALLOT_QUANTITY_EXCEEDED' } });

  const h1 = await holdBallotSeats(db, { userId: fx.users[0]!, entryId: e1Id, seatIds: fx.finishSeats.slice(0, 2), locale: 'en' });
  expect(h1.ok).toBe(true);
  if (!h1.ok) return;
  await db.execute(sql`UPDATE orders SET expires_at = clock_timestamp() - interval '1 minute' WHERE id = ${h1.value.orderId}`);
  await db.execute(sql`UPDATE seat_claims SET expires_at = clock_timestamp() - interval '1 minute' WHERE order_id = ${h1.value.orderId}`);
  expect(await expirePendingOrders(db)).toBe(1);
  expect((await db.select().from(lotteryEntries).where(eq(lotteryEntries.id, e1Id)))[0]?.status).toBe('won');

  const now = await dbNow(db);
  const shortCap = new Date(now.getTime() + 12 * 60_000);
  await db.update(lotteries).set({ claimEndsAt: shortCap }).where(eq(lotteries.id, lotteryId));
  await db.update(lotteryEntries).set({ claimExpiresAt: shortCap }).where(eq(lotteryEntries.id, e1Id));
  const h2 = await holdBallotSeats(db, { userId: fx.users[0]!, entryId: e1Id, seatIds: [fx.finishSeats[0]!], locale: 'en' });
  expect(h2.ok).toBe(true);
  if (!h2.ok) return;
  const ext = await extendHold(db, { userId: fx.users[0]!, orderId: h2.value.orderId });
  expect(ext.ok).toBe(true);
  if (ext.ok) expect(ext.value.expiresAt.getTime()).toBeLessThanOrEqual(shortCap.getTime());
  expect(await extendHold(db, { userId: fx.users[0]!, orderId: h2.value.orderId })).toEqual({ ok: false, error: 'NO_EXTENSIONS_LEFT' });

  const hg = await holdBallotGeneral(db, { userId: fx.users[1]!, entryId: e2Id, standId: fx.standingStandId, count: 1, locale: 'ja' });
  expect(hg.ok).toBe(true);
  if (!hg.ok) return;
  await insertOpenPayment(db, hg.value.orderId, 'sim-gen-1', hg.value.totalMinor);
  const settled = await settlePayment(db, { gateway: 'simulator', eventId: 'ev-gen-1', gatewayRef: 'sim-gen-1', type: 'succeeded', amountMinor: hg.value.totalMinor, currency: 'JPY', chargeRef: 'ch-gen-1', paidAt: await dbNow(db) });
  expect(settled).toBe('PAID');
  expect((await db.select().from(lotteryEntries).where(eq(lotteryEntries.id, e2Id)))[0]?.status).toBe('claimed');
}

async function testAmountMismatchAndDuplicateClaimBlock() {
  const { e1Id } = await setupDrawnLottery();
  const h1 = await holdBallotSeats(db, { userId: fx.users[0]!, entryId: e1Id, seatIds: [fx.finishSeats[0]!], locale: 'en' });
  if (!h1.ok) throw new Error('h1 failed');
  await insertOpenPayment(db, h1.value.orderId, 'sim-mm', h1.value.totalMinor);
  const mm = await settlePayment(db, { gateway: 'simulator', eventId: 'ev-mm', gatewayRef: 'sim-mm', type: 'succeeded', amountMinor: h1.value.totalMinor + 100, currency: 'JPY', chargeRef: 'ch-mm', paidAt: await dbNow(db) });
  expect(mm).toBe('REFUNDED');
  expect((await db.select().from(orders).where(eq(orders.id, h1.value.orderId)))[0]?.status).toBe('cancelled');
  expect((await db.select().from(refunds).where(eq(refunds.orderId, h1.value.orderId)))[0]?.reason).toBe('amount_mismatch');

  const h2 = await holdBallotSeats(db, { userId: fx.users[0]!, entryId: e1Id, seatIds: [fx.finishSeats[0]!], locale: 'en' });
  if (!h2.ok) throw new Error('h2 failed');
  await insertOpenPayment(db, h2.value.orderId, 'sim-o2', h2.value.totalMinor);
  await db.execute(sql`UPDATE orders SET status = 'expired' WHERE id = ${h2.value.orderId}`);
  const h3 = await holdBallotSeats(db, { userId: fx.users[0]!, entryId: e1Id, seatIds: [fx.finishSeats[1]!], locale: 'en' });
  if (!h3.ok) throw new Error('h3 failed');
  await insertOpenPayment(db, h3.value.orderId, 'sim-o3', h3.value.totalMinor);

  expect(await settlePayment(db, { gateway: 'simulator', eventId: 'ev-o3', gatewayRef: 'sim-o3', type: 'succeeded', amountMinor: h3.value.totalMinor, currency: 'JPY', chargeRef: 'ch-o3', paidAt: await dbNow(db) })).toBe('PAID');
  expect(await settlePayment(db, { gateway: 'simulator', eventId: 'ev-o2-late', gatewayRef: 'sim-o2', type: 'succeeded', amountMinor: h2.value.totalMinor, currency: 'JPY', chargeRef: 'ch-o2', paidAt: await dbNow(db) })).toBe('REFUNDED');
  expect((await db.select().from(orders).where(eq(orders.id, h2.value.orderId)))[0]?.status).toBe('cancelled');
  expect((await db.select().from(tickets).where(eq(tickets.orderId, h2.value.orderId)))).toHaveLength(0);

  const gw = { simulator: createSimulatorGateway({ secret: 's'.repeat(32), siteUrl: 'http://localhost:3000' }) };
  const [oFake] = await db.insert(orders).values({ code: 'RR23456799', userId: fx.users[0]!, raceDayId: fx.raceDayId, status: 'pending', currency: 'JPY', totalMinor: 10000, locale: 'en', expiresAt: new Date(Date.now() + 600_000), lotteryEntryId: e1Id }).returning();
  expect(await startCheckout(db, gw, { userId: fx.users[0]!, orderCode: oFake!.code, gateway: 'simulator', locale: 'en', returnUrl: 'http://localhost:3000/en/checkout/return' })).toEqual({ ok: false, error: 'EXPIRED' });
}

async function testLatePaymentsAndWindowExpiry() {
  const pre = await holdSeats(db, { userId: fx.users[3]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[3]!], locale: 'en' });
  if (!pre.ok) throw new Error('pre hold failed');
  await insertOpenPayment(db, pre.value.orderId, 'sim-pre', pre.value.totalMinor);
  await db.execute(sql`DELETE FROM seat_claims WHERE order_id = ${pre.value.orderId}`);
  await db.execute(sql`DELETE FROM order_items WHERE order_id = ${pre.value.orderId}`);
  await db.execute(sql`DELETE FROM payments WHERE order_id = ${pre.value.orderId}`);
  await db.execute(sql`DELETE FROM orders WHERE id = ${pre.value.orderId}`);

  const { lotteryId, e1Id } = await setupDrawnLottery();
  const [regOrder] = await db.insert(orders).values({ code: 'RR34567899', userId: fx.users[3]!, raceDayId: fx.raceDayId, status: 'expired', currency: 'JPY', totalMinor: 10000, locale: 'en', expiresAt: new Date(Date.now() - 60_000) }).returning();
  await db.execute(sql`INSERT INTO order_items (order_id, race_day_id, seat_id, stand_id, price_minor, currency) VALUES (${regOrder!.id}, ${fx.raceDayId}, ${fx.finishSeats[4]!}, ${fx.finishStandId}, 10000, 'JPY')`);
  await insertOpenPayment(db, regOrder!.id, 'sim-reg-late', 10000);
  expect(await settlePayment(db, { gateway: 'simulator', eventId: 'ev-reg-late', gatewayRef: 'sim-reg-late', type: 'succeeded', amountMinor: 10000, currency: 'JPY', chargeRef: 'ch-reg', paidAt: await dbNow(db) })).toBe('REFUNDED');
  const lateMails = await db.select().from(outbox).where(sql`kind = 'late_refund_mail'`);
  expect(lateMails[0]?.payload.reason).toBe('lottery_active');

  const hb = await holdBallotSeats(db, { userId: fx.users[0]!, entryId: e1Id, seatIds: [fx.finishSeats[0]!], locale: 'en' });
  if (!hb.ok) throw new Error('hb failed');
  await insertOpenPayment(db, hb.value.orderId, 'sim-exp', hb.value.totalMinor);
  await db.execute(sql`UPDATE lotteries SET claim_ends_at = clock_timestamp() - interval '1 minute' WHERE id = ${lotteryId}`);
  await db.execute(sql`UPDATE lottery_entries SET claim_expires_at = clock_timestamp() - interval '1 minute' WHERE id = ${e1Id}`);
  expect(await settlePayment(db, { gateway: 'simulator', eventId: 'ev-exp', gatewayRef: 'sim-exp', type: 'succeeded', amountMinor: hb.value.totalMinor, currency: 'JPY', chargeRef: 'ch-exp', paidAt: await dbNow(db) })).toBe('REFUNDED');
  expect((await db.select().from(orders).where(eq(orders.id, hb.value.orderId)))[0]?.status).toBe('cancelled');

  const opened: Array<{ raceDayId: number; version: number; dedupeSuffix: string }> = [];
  expect(await finalizeExpiredLotteries(db, 50, { onGeneralSaleOpened: async (_tdb, inp) => { opened.push(inp); } })).toBe(1);
  expect(opened).toHaveLength(1);
  expect(opened[0]?.dedupeSuffix).toBe(`ballot_done_${lotteryId}`);
  expect((await getRaceDayAvailability(db, { slug: fx.raceDaySlug }))?.salesStatus).toBe('on_sale');
}

async function testProofOnCancelAndAccountDeletion() {
  const { lotteryId, e1Id } = await setupDrawnLottery();
  const h = await holdBallotSeats(db, { userId: fx.users[0]!, entryId: e1Id, seatIds: [fx.finishSeats[0]!], locale: 'en' });
  if (!h.ok) throw new Error('h failed');
  await insertOpenPayment(db, h.value.orderId, 'sim-c', h.value.totalMinor);
  await settlePayment(db, { gateway: 'simulator', eventId: 'ev-c', gatewayRef: 'sim-c', type: 'succeeded', amountMinor: h.value.totalMinor, currency: 'JPY', chargeRef: 'ch-c', paidAt: await dbNow(db) });

  await db.delete(users).where(eq(users.id, fx.users[1]!));
  expect(verifyBallotProof((await getBallotProof(db, lotteryId))!)).toEqual({ valid: true });

  await db.update(raceDays).set({ status: 'cancelled' }).where(eq(raceDays.id, fx.raceDayId));
  expect(await findCancelledRaceDaysNeedingRefund(db)).toContain(fx.raceDayId);
  await db.update(raceDays).set({ status: 'on_sale' }).where(eq(raceDays.id, fx.raceDayId));

  const cancelled = await adminCancelRaceDay(db, fx.admin, { raceDayId: fx.raceDayId, confirmVenueName: 'Tokyo Racecourse', note: 'typhoon' });
  expect(cancelled.ok).toBe(true);
  expect((await db.select().from(lotteries).where(eq(lotteries.id, lotteryId)))[0]?.status).toBe('cancelled');
  expect(verifyBallotProof((await getBallotProof(db, lotteryId))!)).toEqual({ valid: true });
}

describe('ballot claim holds, checkout, late payments, expiry, cancel, and deletion', () => {
  it('enforces IDOR/stand/qty checks, allows partial claim after hold expiry, and caps extendHold at claim_ends_at', testHoldChecksPartialClaimAndExtendCap);
  it('recovers from amount_mismatch without occupying unique slot and blocks O2 checkout after O1 paid', testAmountMismatchAndDuplicateClaimBlock);
  it('refunds late payment on pre-ballot regular order (lottery_active) and after window expiry', testLatePaymentsAndWindowExpiry);
  it('preserves proof validity on race day cancel and account deletion', testProofOnCancelAndAccountDeletion);
});
