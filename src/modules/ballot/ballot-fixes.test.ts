import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import {
  lotteryEntries,
  orders,
  outbox,
  packageRaceDays,
  packages,
  payments,
  raceDays,
  raceDayStands,
  refunds,
  seatClaims,
  seats,
  stands,
  tickets,
} from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { settlePayment, type SettleStep } from '@/modules/payments';
import {
  createLottery,
  drawDueLotteries,
  drawLottery,
  getBallotProof,
  holdBallotSeats,
  submitBallotEntry,
  verifyBallotProof,
} from './index';
import {
  dbNow,
  insertOpenPayment,
  seedBallotWorld,
  shiftLotteryPastClose,
  shiftRaceDayCutoffPassed,
  TEST_BALLOT_SECRET,
  type BallotTestWorld,
} from './ballot-test-fixtures';

let db: Db;
let fx: BallotTestWorld;

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedBallotWorld(db);
});

async function createOpenBallot(raceDayId = fx.raceDayId) {
  const now = await dbNow(db);
  const created = await createLottery(db, fx.admin, {
    raceDayId,
    registrationOpensAt: new Date(now.getTime() - 60_000),
    registrationClosesAt: new Date(now.getTime() + 3_600_000),
  }, { masterSecret: TEST_BALLOT_SECRET });
  if (!created.ok) throw new Error(`create failed: ${created.error}`);
  return created.value.lotteryId;
}

async function seedPackageForDay(raceDayId: number, isDemo: boolean, slug: string) {
  const [pkg] = await db.insert(packages).values({
    slug,
    venueId: fx.venueId,
    nameEn: `Pkg ${slug}`,
    nameJa: `Pkg ${slug}`,
    nameVi: `Pkg ${slug}`,
    status: 'on_sale',
    discountBps: 500,
    isDemo,
  }).returning({ id: packages.id });
  await db.insert(packageRaceDays).values({
    packageId: pkg!.id,
    raceDayId,
    venueId: fx.venueId,
    dayOrder: 1,
  });
}

async function testSubmitRejectedAfterCutoff() {
  const lotteryId = await createOpenBallot();
  await shiftRaceDayCutoffPassed(db, fx.raceDayId);
  const res = await submitBallotEntry(db, {
    userId: fx.users[0]!,
    lotteryId,
    standId: fx.finishStandId,
    quantity: 1,
  });
  expect(res).toEqual({ ok: false, error: 'NOT_OPEN' });
}

async function testZeroEntryDrawNotifiesGeneralSaleOnce() {
  const lotteryId = await createOpenBallot();
  await shiftLotteryPastClose(db, lotteryId);
  const calls: Array<{ raceDayId: number; version: number; dedupeSuffix: string; actorIsDemo?: boolean }> = [];
  const res = await drawLottery(db, fx.admin, lotteryId, {
    masterSecrets: [TEST_BALLOT_SECRET],
    onGeneralSaleOpened: async (tdb, input) => {
      calls.push(input);
      await tdb.execute(sql`
        INSERT INTO outbox (kind, payload, dedupe_key)
        VALUES ('ballot_expired_mail', ${JSON.stringify({ probe: true })}::jsonb, ${`probe:${input.dedupeSuffix}`})
      `);
    },
  });
  expect(res.ok).toBe(true);
  if (!res.ok) return;
  expect(res.value.status).toBe('completed');
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ raceDayId: fx.raceDayId, dedupeSuffix: `ballot_done_${lotteryId}`, actorIsDemo: false });
  const [day] = await db.select().from(raceDays).where(eq(raceDays.id, fx.raceDayId));
  expect(day?.version).toBe(calls[0]!.version);
  expect(await db.select().from(outbox).where(sql`dedupe_key = ${`probe:ballot_done_${lotteryId}`}`)).toHaveLength(1);
}

async function testZeroWinnerDrawAndDueJobNotifyGeneralSale() {
  // Add an empty stand so an entry targeting it loses while standing stand keeps free seats
  const [emptyStand] = await db.insert(stands).values({
    venueId: fx.venueId, code: 'main', kind: 'reserved', capacity: 1, covered: false, trackView: 'rail',
  }).returning({ id: stands.id });
  await db.insert(raceDayStands).values({
    raceDayId: fx.raceDayId, standId: emptyStand!.id, venueId: fx.venueId, priceMinor: 5000, currency: 'JPY',
  });
  const lotteryId = await createOpenBallot();
  expect((await submitBallotEntry(db, { userId: fx.users[0]!, lotteryId, standId: emptyStand!.id, quantity: 1 })).ok).toBe(true);
  await shiftLotteryPastClose(db, lotteryId);
  const calls: string[] = [];
  const drawn = await drawDueLotteries(db, [TEST_BALLOT_SECRET], 20, {
    onGeneralSaleOpened: async (_tdb, input) => { calls.push(input.dedupeSuffix); },
  });
  expect(drawn).toBe(1);
  expect(calls).toEqual([`ballot_done_${lotteryId}`]);
  expect((await db.select().from(seats).where(eq(seats.standId, emptyStand!.id)))).toHaveLength(0);
}

async function testWinnerDrawDoesNotNotifyGeneralSale() {
  const lotteryId = await createOpenBallot();
  expect((await submitBallotEntry(db, { userId: fx.users[0]!, lotteryId, standId: fx.finishStandId, quantity: 1 })).ok).toBe(true);
  await shiftLotteryPastClose(db, lotteryId);
  let called = 0;
  const res = await drawLottery(db, fx.admin, lotteryId, {
    masterSecrets: [TEST_BALLOT_SECRET],
    onGeneralSaleOpened: async () => { called++; },
  });
  expect(res.ok && res.value.status).toBe('claim_window');
  expect(called).toBe(0);
}

async function testDemoPackageDoesNotBlockRealAdminCreateLottery() {
  await seedPackageForDay(fx.raceDayId, true, 'demo-pkg');
  const now = await dbNow(db);
  const okRes = await createLottery(db, fx.admin, {
    raceDayId: fx.raceDayId,
    registrationOpensAt: new Date(now.getTime() - 60_000),
    registrationClosesAt: new Date(now.getTime() + 3_600_000),
  }, { masterSecret: TEST_BALLOT_SECRET });
  expect(okRes.ok).toBe(true);

  const [day2] = await db.insert(raceDays).values({
    slug: 'tokyo-day-2', venueId: fx.venueId, onDate: '2027-06-06',
    firstRaceAt: new Date(now.getTime() + 10 * 86_400_000),
    status: 'on_sale', dateStatus: 'confirmed',
  }).returning({ id: raceDays.id });
  await db.insert(raceDayStands).values({
    raceDayId: day2!.id, standId: fx.finishStandId, venueId: fx.venueId, priceMinor: 10000, currency: 'JPY',
  });
  await seedPackageForDay(day2!.id, false, 'real-pkg');
  const blocked = await createLottery(db, fx.admin, {
    raceDayId: day2!.id,
    registrationOpensAt: new Date(now.getTime() - 60_000),
    registrationClosesAt: new Date(now.getTime() + 3_600_000),
  }, { masterSecret: TEST_BALLOT_SECRET });
  expect(blocked).toEqual({ ok: false, error: 'IN_ACTIVE_PACKAGE' });
}

async function testUniquePaidConflictRecoveryPglite() {
  const lotteryId = await createOpenBallot();
  const entry = await submitBallotEntry(db, { userId: fx.users[0]!, lotteryId, standId: fx.finishStandId, quantity: 2 });
  if (!entry.ok) throw new Error('entry failed');
  await shiftLotteryPastClose(db, lotteryId);
  expect((await drawLottery(db, fx.admin, lotteryId, { masterSecrets: [TEST_BALLOT_SECRET] })).ok).toBe(true);

  const h1 = await holdBallotSeats(db, { userId: fx.users[0]!, entryId: entry.value.entryId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
  if (!h1.ok) throw new Error('h1 failed');
  await insertOpenPayment(db, h1.value.orderId, 'pg-dup-1', h1.value.totalMinor);
  expect(await settlePayment(db, {
    gateway: 'simulator', eventId: 'pg-ev-dup-1', gatewayRef: 'pg-dup-1',
    type: 'succeeded', amountMinor: h1.value.totalMinor, currency: 'JPY',
    chargeRef: 'ch-dup-1', paidAt: await dbNow(db),
  })).toBe('PAID');

  await db.execute(sql`UPDATE lottery_entries SET status = 'won'::lottery_entry_status, order_id = NULL WHERE id = ${entry.value.entryId}`);
  const h2 = await holdBallotSeats(db, { userId: fx.users[0]!, entryId: entry.value.entryId, seatIds: [fx.finishSeats[1]!], locale: 'en' });
  if (!h2.ok) throw new Error('h2 failed');
  await insertOpenPayment(db, h2.value.orderId, 'pg-dup-2', h2.value.totalMinor);

  const steps: SettleStep[] = [];
  const dupEvent = {
    gateway: 'simulator' as const, eventId: 'pg-ev-dup-2', gatewayRef: 'pg-dup-2',
    type: 'succeeded' as const, amountMinor: h2.value.totalMinor, currency: 'JPY' as const,
    chargeRef: 'ch-dup-2', paidAt: await dbNow(db),
  };
  expect(await settlePayment(db, dupEvent, { onStep: (s) => { steps.push(s); } })).toBe('REFUNDED');
  const claimsIdx = steps.indexOf('after_claims_update');
  expect(claimsIdx).toBeGreaterThan(-1);
  expect(steps.indexOf('after_refund_insert')).toBeGreaterThan(claimsIdx);
  expect(steps.indexOf('after_outbox_enqueue')).toBeGreaterThan(claimsIdx);

  expect((await db.select().from(orders).where(eq(orders.id, h1.value.orderId)))[0]?.status).toBe('paid');
  expect((await db.select().from(tickets).where(eq(tickets.orderId, h1.value.orderId)))).toHaveLength(1);
  expect((await db.select().from(orders).where(eq(orders.id, h2.value.orderId)))[0]?.status).toBe('cancelled');
  expect((await db.select().from(tickets).where(eq(tickets.orderId, h2.value.orderId)))).toHaveLength(0);
  expect((await db.select().from(payments).where(eq(payments.gatewayRef, 'pg-dup-2')))[0]).toMatchObject({ status: 'succeeded', chargeRef: 'ch-dup-2' });
  const [r2] = await db.select().from(refunds).where(eq(refunds.orderId, h2.value.orderId));
  expect(r2).toMatchObject({ reason: 'late_payment', status: 'queued', amountMinor: h2.value.totalMinor });
  const outboxRows = await db.select().from(outbox);
  expect(outboxRows.some((r) => r.kind === 'send_refund' && (r.payload as { refundId?: number }).refundId === r2!.id)).toBe(true);
  expect(outboxRows.some((r) => r.kind === 'late_refund_mail' && (r.payload as { reason?: string; orderId?: number }).reason === 'ballot_already_claimed' && (r.payload as { orderId?: number }).orderId === h2.value.orderId)).toBe(true);
  const claims = await db.select().from(seatClaims);
  expect(claims.filter((c) => c.seatId === fx.finishSeats[0] && c.state === 'sold' && c.orderId === h1.value.orderId)).toHaveLength(1);
  expect(claims.filter((c) => c.seatId === fx.finishSeats[1])).toHaveLength(0);
  expect(verifyBallotProof((await getBallotProof(db, lotteryId))!)).toEqual({ valid: true });
  expect((await db.select().from(lotteryEntries).where(eq(lotteryEntries.id, entry.value.entryId)))[0]?.status).toBe('won');
  expect(await settlePayment(db, dupEvent)).toBe('DUPLICATE');
}

describe('ballot P2 fixes', () => {
  it('P2-2: rejects submitBallotEntry after race day sales cutoff', testSubmitRejectedAfterCutoff);
  it('P2-4: notifies general sale once inside tx on 0-entry drawLottery', testZeroEntryDrawNotifiesGeneralSaleOnce);
  it('P2-4: notifies general sale once on 0-winner drawDueLotteries', testZeroWinnerDrawAndDueJobNotifyGeneralSale);
  it('P2-4: does not notify general sale when draw has winners', testWinnerDrawDoesNotNotifyGeneralSale);
  it('P2-5: demo on_sale package does not block real admin createLottery while real package does', testDemoPackageDoesNotBlockRealAdminCreateLottery);
  it('P2-10(2): recovers from 23505 orders_lottery_entry_paid_unique cleanly in tx2', testUniquePaidConflictRecoveryPglite);
});
