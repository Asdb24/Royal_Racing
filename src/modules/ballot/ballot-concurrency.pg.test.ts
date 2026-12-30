import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import * as schema from '@/db/schema';
import { lotteries, lotteryEntries, orders, refunds, seatClaims, tickets, users } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { holdGeneral, holdSeats } from '@/modules/booking';
import { settlePayment } from '@/modules/payments';
import {
  createLottery,
  drawLottery,
  finalizeExpiredLotteries,
  getBallotProof,
  holdBallotSeats,
  submitBallotEntry,
  verifyBallotProof,
  withdrawBallotEntry,
} from './index';
import {
  dbNow,
  insertOpenPayment,
  seedBallotWorld,
  shiftLotteryPastClose,
  TEST_BALLOT_SECRET,
  truncateBallotWorld,
  type BallotTestWorld,
} from './ballot-test-fixtures';

let pgDb: PgTestDb;
let db: Db;
let fx: BallotTestWorld;

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

beforeEach(async () => {
  await truncateBallotWorld(db);
  fx = await seedBallotWorld(db);
});

afterAll(async () => {
  await pgDb.drop();
});

function isDeadlockError(err: unknown): boolean {
  let cur: unknown = err;
  while (cur && typeof cur === 'object') {
    if ((cur as { code?: string }).code === '40P01') return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

async function runOnTwoConnections<A, B>(
  fnA: (cdb: Db) => Promise<A>,
  fnB: (cdb: Db) => Promise<B>,
): Promise<[A, B]> {
  const c1 = await pgDb.pool.connect();
  const c2 = await pgDb.pool.connect();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  try {
    const db1 = drizzle(c1, { schema, casing: 'snake_case' }) as unknown as Db;
    const db2 = drizzle(c2, { schema, casing: 'snake_case' }) as unknown as Db;
    const p1 = gate.then(() => fnA(db1));
    const p2 = gate.then(() => fnB(db2));
    release();
    return await Promise.all([p1, p2]);
  } finally {
    c1.release();
    c2.release();
  }
}

async function createOpenLottery() {
  const now = await dbNow(db);
  const created = await createLottery(db, fx.admin, {
    raceDayId: fx.raceDayId,
    registrationOpensAt: new Date(now.getTime() - 60_000),
    registrationClosesAt: new Date(now.getTime() + 3_600_000),
  }, { masterSecret: TEST_BALLOT_SECRET });
  if (!created.ok) throw new Error('create failed');
  return created.value.lotteryId;
}

async function testTwoDrawsAtOnce() {
  const lotteryId = await createOpenLottery();
  await submitBallotEntry(db, { userId: fx.users[0]!, lotteryId, standId: fx.finishStandId, quantity: 2 });
  await shiftLotteryPastClose(db, lotteryId);

  const [r1, r2] = await runOnTwoConnections(
    (cdb) => drawLottery(cdb, fx.admin, lotteryId, { masterSecrets: [TEST_BALLOT_SECRET] }),
    (cdb) => drawLottery(cdb, fx.admin, lotteryId, { masterSecrets: [TEST_BALLOT_SECRET] }),
  );
  expect([r1.ok, r2.ok].filter(Boolean)).toHaveLength(1);
  expect(r1.ok ? r2 : r1).toEqual({ ok: false, error: 'ALREADY_DRAWN' });
  expect(verifyBallotProof((await getBallotProof(db, lotteryId))!)).toEqual({ valid: true });
}

async function testEntryAndWithdrawAgainstDraw() {
  const lotteryId = await createOpenLottery();
  const e0 = await submitBallotEntry(db, { userId: fx.users[0]!, lotteryId, standId: fx.finishStandId, quantity: 1 });
  if (!e0.ok) throw new Error('entry failed');
  await shiftLotteryPastClose(db, lotteryId);

  const [enterRes, drawRes] = await runOnTwoConnections(
    (cdb) => submitBallotEntry(cdb, { userId: fx.users[1]!, lotteryId, standId: fx.finishStandId, quantity: 2 }),
    (cdb) => drawLottery(cdb, fx.admin, lotteryId, { masterSecrets: [TEST_BALLOT_SECRET] }),
  );
  expect(enterRes.ok).toBe(false);
  expect(drawRes.ok).toBe(true);
  expect(verifyBallotProof((await getBallotProof(db, lotteryId))!)).toEqual({ valid: true });

  // Second round: withdraw at closing second raced against draw
  const l2 = await createOpenLotteryWithExtraDay();
  const ew = await submitBallotEntry(db, { userId: fx.users[0]!, lotteryId: l2, standId: fx.finishStandId, quantity: 1 });
  if (!ew.ok) throw new Error('entry 2 failed');
  await shiftLotteryPastClose(db, l2);

  const [withdrawRes, drawRes2] = await runOnTwoConnections(
    (cdb) => withdrawBallotEntry(cdb, { userId: fx.users[0]!, entryId: ew.value.entryId }),
    (cdb) => drawLottery(cdb, fx.admin, l2, { masterSecrets: [TEST_BALLOT_SECRET] }),
  );
  expect(withdrawRes.ok).toBe(false);
  expect(drawRes2.ok).toBe(true);
  const rows = await db.select().from(lotteryEntries).where(eq(lotteryEntries.lotteryId, l2));
  expect(rows.every((r) => !(r.status === 'withdrawn' && r.drawRank !== null))).toBe(true);
  expect(verifyBallotProof((await getBallotProof(db, l2))!)).toEqual({ valid: true });
}

async function createOpenLotteryWithExtraDay() {
  const now = await dbNow(db);
  const [day2] = await db.insert(schema.raceDays).values({
    slug: 'tokyo-ballot-2',
    venueId: fx.venueId,
    onDate: '2027-06-08',
    firstRaceAt: new Date(now.getTime() + 14 * 86_400_000),
    status: 'on_sale',
    dateStatus: 'confirmed',
  }).returning();
  await db.insert(schema.raceDayStands).values({
    raceDayId: day2!.id,
    standId: fx.finishStandId,
    venueId: fx.venueId,
    priceMinor: 10000,
    currency: 'JPY',
  });
  const created = await createLottery(db, fx.admin, {
    raceDayId: day2!.id,
    registrationOpensAt: new Date(now.getTime() - 60_000),
    registrationClosesAt: new Date(now.getTime() + 3_600_000),
  }, { masterSecret: TEST_BALLOT_SECRET });
  if (!created.ok) throw new Error('create l2 failed');
  return created.value.lotteryId;
}

async function testWinnerPaysInTwoTabs() {
  const lotteryId = await createOpenLottery();
  const e = await submitBallotEntry(db, { userId: fx.users[0]!, lotteryId, standId: fx.finishStandId, quantity: 2 });
  if (!e.ok) throw new Error('entry failed');
  await shiftLotteryPastClose(db, lotteryId);
  const drawn = await drawLottery(db, fx.admin, lotteryId, { masterSecrets: [TEST_BALLOT_SECRET] });
  if (!drawn.ok) throw new Error('draw failed');

  const h1 = await holdBallotSeats(db, { userId: fx.users[0]!, entryId: e.value.entryId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
  if (!h1.ok) throw new Error('h1 failed');
  await insertOpenPayment(db, h1.value.orderId, 'tab-1', h1.value.totalMinor);
  await db.execute(sql`UPDATE orders SET status = 'expired' WHERE id = ${h1.value.orderId}`);
  const h2 = await holdBallotSeats(db, { userId: fx.users[0]!, entryId: e.value.entryId, seatIds: [fx.finishSeats[1]!], locale: 'en' });
  if (!h2.ok) throw new Error('h2 failed');
  await insertOpenPayment(db, h2.value.orderId, 'tab-2', h2.value.totalMinor);

  const now = await dbNow(db);
  const [s1, s2] = await runOnTwoConnections(
    (cdb) => settlePayment(cdb, { gateway: 'simulator', eventId: 'ev-tab-1', gatewayRef: 'tab-1', type: 'succeeded', amountMinor: h1.value.totalMinor, currency: 'JPY', chargeRef: 'ch-tab-1', paidAt: now }),
    (cdb) => settlePayment(cdb, { gateway: 'simulator', eventId: 'ev-tab-2', gatewayRef: 'tab-2', type: 'succeeded', amountMinor: h2.value.totalMinor, currency: 'JPY', chargeRef: 'ch-tab-2', paidAt: now }),
  );
  expect([s1 === 'PAID' || s1 === 'PAID_LATE', s2 === 'PAID' || s2 === 'PAID_LATE'].filter(Boolean)).toHaveLength(1);
  expect([s1, s2]).toContain('REFUNDED');
  expect(await db.select().from(tickets)).toHaveLength(1);
  expect(await db.select().from(orders).where(sql`status IN ('paid', 'partially_refunded', 'refunded')`)).toHaveLength(1);
  expect((await db.select().from(lotteryEntries).where(eq(lotteryEntries.id, e.value.entryId)))[0]?.status).toBe('claimed');
}

async function testNormalHoldAgainstCreateLottery() {
  const now = await dbNow(db);
  const [holdRes, createRes] = await runOnTwoConnections(
    (cdb) => holdSeats(cdb, { userId: fx.users[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], locale: 'en' }),
    (cdb) => createLottery(cdb, fx.admin, {
      raceDayId: fx.raceDayId,
      registrationOpensAt: new Date(now.getTime() - 60_000),
      registrationClosesAt: new Date(now.getTime() + 3_600_000),
    }, { masterSecret: TEST_BALLOT_SECRET }),
  );
  expect(holdRes.ok && createRes.ok).toBe(false);
  if (holdRes.ok) expect(createRes).toEqual({ ok: false, error: 'HAS_EXISTING_ORDERS' });
  if (createRes.ok) expect(holdRes).toMatchObject({ ok: false, error: { code: 'BALLOT_ONLY' } });

  await db.execute(sql`DELETE FROM seat_claims`);
  await db.execute(sql`DELETE FROM order_items`);
  await db.execute(sql`DELETE FROM orders`);
  await db.execute(sql`DELETE FROM lotteries`);
  const [genRes, createRes2] = await runOnTwoConnections(
    (cdb) => holdGeneral(cdb, { userId: fx.users[1]!, raceDayId: fx.raceDayId, standId: fx.standingStandId, count: 1, locale: 'en' }),
    (cdb) => createLottery(cdb, fx.admin, {
      raceDayId: fx.raceDayId,
      registrationOpensAt: new Date(now.getTime() - 60_000),
      registrationClosesAt: new Date(now.getTime() + 3_600_000),
    }, { masterSecret: TEST_BALLOT_SECRET }),
  );
  expect(genRes.ok && createRes2.ok).toBe(false);
}

async function testClaimAgainstExpiry() {
  const lotteryId = await createOpenLottery();
  const e = await submitBallotEntry(db, { userId: fx.users[0]!, lotteryId, standId: fx.finishStandId, quantity: 1 });
  if (!e.ok) throw new Error('entry failed');
  await shiftLotteryPastClose(db, lotteryId);
  const drawn = await drawLottery(db, fx.admin, lotteryId, { masterSecrets: [TEST_BALLOT_SECRET] });
  if (!drawn.ok) throw new Error('draw failed');

  const h = await holdBallotSeats(db, { userId: fx.users[0]!, entryId: e.value.entryId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
  if (!h.ok) throw new Error('hold failed');
  await insertOpenPayment(db, h.value.orderId, 'claim-vs-exp', h.value.totalMinor);
  await db.execute(sql`UPDATE lotteries SET claim_ends_at = clock_timestamp() - interval '1 millisecond' WHERE id = ${lotteryId}`);
  await db.execute(sql`UPDATE lottery_entries SET claim_expires_at = clock_timestamp() - interval '1 millisecond' WHERE id = ${e.value.entryId}`);

  const deadlocks: unknown[] = [];
  const [settleRes] = await runOnTwoConnections(
    async (cdb) => {
      try {
        return await settlePayment(cdb, { gateway: 'simulator', eventId: 'ev-cve', gatewayRef: 'claim-vs-exp', type: 'succeeded', amountMinor: h.value.totalMinor, currency: 'JPY', chargeRef: 'ch-cve', paidAt: new Date() });
      } catch (err) {
        if (isDeadlockError(err)) deadlocks.push(err);
        throw err;
      }
    },
    async (cdb) => {
      try {
        return await finalizeExpiredLotteries(cdb, 50);
      } catch (err) {
        if (isDeadlockError(err)) deadlocks.push(err);
        throw err;
      }
    },
  );
  expect(deadlocks).toHaveLength(0);
  expect(settleRes).toBe('REFUNDED');
  expect((await db.select().from(lotteryEntries).where(eq(lotteryEntries.id, e.value.entryId)))[0]?.status).toBe('expired');
  expect((await db.select().from(lotteries).where(eq(lotteries.id, lotteryId)))[0]?.status).toBe('completed');
  expect(await db.select().from(tickets)).toHaveLength(0);
  expect(await db.select().from(seatClaims)).toHaveLength(0);
}

async function testDeleteUserConcurrentlyWithDrawAndSettle() {
  const lotteryId = await createOpenLottery();
  await submitBallotEntry(db, { userId: fx.users[0]!, lotteryId, standId: fx.finishStandId, quantity: 1 });
  const e1 = await submitBallotEntry(db, { userId: fx.users[1]!, lotteryId, standId: fx.finishStandId, quantity: 1 });
  if (!e1.ok) throw new Error('entry failed');
  await shiftLotteryPastClose(db, lotteryId);

  const deadlocks: unknown[] = [];
  await runOnTwoConnections(
    async (cdb) => {
      try { await cdb.delete(users).where(eq(users.id, fx.users[0]!)); } catch (err) { if (isDeadlockError(err)) deadlocks.push(err); else throw err; }
    },
    async (cdb) => {
      try { await drawLottery(cdb, fx.admin, lotteryId, { masterSecrets: [TEST_BALLOT_SECRET] }); } catch (err) { if (isDeadlockError(err)) deadlocks.push(err); else throw err; }
    },
  );
  expect(deadlocks).toHaveLength(0);
  expect(verifyBallotProof((await getBallotProof(db, lotteryId))!)).toEqual({ valid: true });

  // Post-draw: delete winner concurrently with settlePayment
  const h = await holdBallotSeats(db, { userId: fx.users[1]!, entryId: e1.value.entryId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
  if (!h.ok) throw new Error('hold failed');
  await insertOpenPayment(db, h.value.orderId, 'del-vs-settle', h.value.totalMinor);
  const now = await dbNow(db);
  const [, settleOutcome] = await runOnTwoConnections(
    async (cdb) => {
      try { await cdb.delete(users).where(eq(users.id, fx.users[1]!)); } catch (err) { if (isDeadlockError(err)) deadlocks.push(err); else throw err; }
    },
    async (cdb) => {
      try {
        return await settlePayment(cdb, { gateway: 'simulator', eventId: 'ev-dvs', gatewayRef: 'del-vs-settle', type: 'succeeded', amountMinor: h.value.totalMinor, currency: 'JPY', chargeRef: 'ch-dvs', paidAt: now });
      } catch (err) {
        if (isDeadlockError(err)) deadlocks.push(err);
        throw err;
      }
    },
  );
  expect(deadlocks).toHaveLength(0);
  if (settleOutcome === 'REFUNDED') {
    expect(await db.select().from(refunds).where(eq(refunds.orderId, h.value.orderId))).toHaveLength(1);
    expect(await db.select().from(seatClaims)).toHaveLength(0);
  }
  expect(verifyBallotProof((await getBallotProof(db, lotteryId))!)).toEqual({ valid: true });
}

describe('ballot two-connection PostgreSQL concurrency', () => {
  it('1. two draws at once: exactly one succeeds, one returns ALREADY_DRAWN, zero deadlocks', testTwoDrawsAtOnce);
  it('2. entry and withdraw at closing second against draw: serialized with valid proof', testEntryAndWithdrawAgainstDraw);
  it('3. winner who pays in two tabs: exactly one paid order, one refunded as cancelled, zero deadlocks', testWinnerPaysInTwoTabs);
  it('4. normal hold (reserved & general) against createLottery: mutually exclusive, zero deadlocks', testNormalHoldAgainstCreateLottery);
  it('5. claim against expiry: never both claimed and expired, zero orphan seat_claims', testClaimAgainstExpiry);
  it('6. deleting an account with an entry concurrently with draw and settle: zero 40P01 and valid proof', testDeleteUserConcurrentlyWithDrawAndSettle);
});
