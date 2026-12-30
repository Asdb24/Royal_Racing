import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import * as schema from '@/db/schema';
import { lotteries, lotteryEntries, orders, outbox, payments, raceDays, refunds, seatClaims, tickets, users } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { changeRaceDayStatus, updateStandPrices } from '@/modules/admin';
import { runDemoReset } from '@/modules/demo';
import { settlePayment, type SettleStep } from '@/modules/payments';
import {
  createLottery,
  drawLottery,
  finalizeExpiredLotteries,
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
  TEST_BALLOT_ROTATED,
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

async function seedDrawnLotteryPg() {
  const now = await dbNow(db);
  const created = await createLottery(db, fx.admin, {
    raceDayId: fx.raceDayId,
    registrationOpensAt: new Date(now.getTime() - 60_000),
    registrationClosesAt: new Date(now.getTime() + 3_600_000),
  }, { masterSecret: TEST_BALLOT_SECRET });
  if (!created.ok) throw new Error('create failed');
  const e1 = await submitBallotEntry(db, { userId: fx.users[0]!, lotteryId: created.value.lotteryId, standId: fx.finishStandId, quantity: 2 });
  if (!e1.ok) throw new Error('entry failed');
  await shiftLotteryPastClose(db, created.value.lotteryId);
  const drawn = await drawLottery(db, fx.admin, created.value.lotteryId, { masterSecrets: [TEST_BALLOT_ROTATED, TEST_BALLOT_SECRET] });
  if (!drawn.ok) throw new Error('draw failed');
  return { lotteryId: created.value.lotteryId, entryId: e1.value.entryId };
}

async function testUniquePaidConflictRecovery() {
  const { lotteryId, entryId } = await seedDrawnLotteryPg();
  const h1 = await holdBallotSeats(db, { userId: fx.users[0]!, entryId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
  if (!h1.ok) throw new Error('h1 failed');
  await insertOpenPayment(db, h1.value.orderId, 'pg-dup-1', h1.value.totalMinor);
  const firstPaid = await settlePayment(db, {
    gateway: 'simulator', eventId: 'pg-ev-dup-1', gatewayRef: 'pg-dup-1',
    type: 'succeeded', amountMinor: h1.value.totalMinor, currency: 'JPY',
    chargeRef: 'ch-dup-1', paidAt: await dbNow(db),
  });
  expect(firstPaid).toBe('PAID');
  expect((await db.select().from(orders).where(eq(orders.id, h1.value.orderId)))[0]?.status).toBe('paid');
  expect((await db.select().from(lotteryEntries).where(eq(lotteryEntries.id, entryId)))[0]?.status).toBe('claimed');

  // Re-open only lottery_entries while h1 still holds the orders_lottery_entry_paid_unique slot
  await db.execute(sql`UPDATE lottery_entries SET status = 'won'::lottery_entry_status, order_id = NULL WHERE id = ${entryId}`);
  const h2 = await holdBallotSeats(db, { userId: fx.users[0]!, entryId, seatIds: [fx.finishSeats[1]!], locale: 'en' });
  if (!h2.ok) throw new Error('h2 failed');
  await insertOpenPayment(db, h2.value.orderId, 'pg-dup-2', h2.value.totalMinor);

  const steps: SettleStep[] = [];
  const dupEvent = {
    gateway: 'simulator' as const, eventId: 'pg-ev-dup-2', gatewayRef: 'pg-dup-2',
    type: 'succeeded' as const, amountMinor: h2.value.totalMinor, currency: 'JPY' as const,
    chargeRef: 'ch-dup-2', paidAt: await dbNow(db),
  };
  const outcome = await settlePayment(db, dupEvent, { onStep: (step) => { steps.push(step); } });
  expect(outcome).toBe('REFUNDED');
  const claimsIdx = steps.indexOf('after_claims_update');
  expect(claimsIdx).toBeGreaterThan(-1);
  expect(steps.indexOf('after_refund_insert')).toBeGreaterThan(claimsIdx);
  expect(steps.indexOf('after_outbox_enqueue')).toBeGreaterThan(claimsIdx);

  expect((await db.select().from(orders).where(eq(orders.id, h1.value.orderId)))[0]?.status).toBe('paid');
  expect((await db.select().from(tickets).where(eq(tickets.orderId, h1.value.orderId)))).toHaveLength(1);
  expect((await db.select().from(orders).where(eq(orders.id, h2.value.orderId)))[0]?.status).toBe('cancelled');
  expect((await db.select().from(tickets).where(eq(tickets.orderId, h2.value.orderId)))).toHaveLength(0);
  const [p2] = await db.select().from(payments).where(eq(payments.gatewayRef, 'pg-dup-2'));
  expect(p2?.status).toBe('succeeded');
  expect(p2?.chargeRef).toBe('ch-dup-2');
  const h2Refunds = await db.select().from(refunds).where(eq(refunds.orderId, h2.value.orderId));
  expect(h2Refunds).toHaveLength(1);
  expect(h2Refunds[0]).toMatchObject({ reason: 'late_payment', status: 'queued', amountMinor: h2.value.totalMinor });
  const outboxRows = await db.select().from(outbox);
  expect(outboxRows.some((r) => r.kind === 'send_refund' && (r.payload as { refundId?: number }).refundId === h2Refunds[0]!.id)).toBe(true);
  expect(outboxRows.some((r) => r.kind === 'late_refund_mail' && (r.payload as { reason?: string; orderId?: number }).reason === 'ballot_already_claimed' && (r.payload as { orderId?: number }).orderId === h2.value.orderId)).toBe(true);
  const allClaims = await db.select().from(seatClaims);
  expect(allClaims.filter((c) => c.seatId === fx.finishSeats[0] && c.state === 'sold' && c.orderId === h1.value.orderId)).toHaveLength(1);
  expect(allClaims.filter((c) => c.seatId === fx.finishSeats[1])).toHaveLength(0);
  expect(verifyBallotProof((await getBallotProof(db, lotteryId))!)).toEqual({ valid: true });
  expect(await settlePayment(db, dupEvent)).toBe('DUPLICATE');
}

async function testAdminLocksAndGeneralSaleHook() {
  const { lotteryId } = await seedDrawnLotteryPg();
  expect(await updateStandPrices(db, fx.admin, {
    raceDayId: fx.raceDayId, expectedVersion: 1, prices: [{ standId: fx.finishStandId, priceMinor: 15000 }],
  })).toEqual({ ok: false, error: 'LOTTERY_ACTIVE' });
  expect(await changeRaceDayStatus(db, fx.admin, {
    raceDayId: fx.raceDayId, from: 'on_sale', to: 'closed',
  })).toEqual({ ok: false, error: 'LOTTERY_ACTIVE' });

  await db.execute(sql`UPDATE lotteries SET claim_ends_at = clock_timestamp() - interval '1 minute' WHERE id = ${lotteryId}`);
  let hookSawVersion = 0;
  const finalized = await finalizeExpiredLotteries(db, 50, {
    onGeneralSaleOpened: async (tdb, inp) => {
      hookSawVersion = inp.version;
      expect(inp.dedupeSuffix).toBe(`ballot_done_${lotteryId}`);
      await tdb.execute(sql`
        INSERT INTO outbox (kind, payload, dedupe_key)
        VALUES ('ballot_expired_mail', ${JSON.stringify({ probe: true })}::jsonb, ${`probe:${inp.dedupeSuffix}`})
      `);
    },
  });
  expect(finalized).toBe(1);
  expect(hookSawVersion).toBeGreaterThan(1);
  expect((await db.select().from(raceDays).where(eq(raceDays.id, fx.raceDayId)))[0]?.version).toBe(hookSawVersion);
  expect((await db.select().from(outbox).where(sql`dedupe_key = ${`probe:ballot_done_${lotteryId}`}`))).toHaveLength(1);

  expect((await updateStandPrices(db, fx.admin, {
    raceDayId: fx.raceDayId, expectedVersion: hookSawVersion, prices: [{ standId: fx.finishStandId, priceMinor: 15000 }],
  })).ok).toBe(true);
}

async function testDemoResetIsolationAndSecondConnection() {
  const { lotteryId } = await seedDrawnLotteryPg();
  const res = await runDemoReset(db, { demoMode: true, dataDir: null });
  expect(res.ok).toBe(true);
  expect((await db.select().from(lotteries).where(eq(lotteries.id, lotteryId)))).toHaveLength(1);
  expect((await db.select().from(lotteryEntries).where(eq(lotteryEntries.lotteryId, lotteryId)))).toHaveLength(1);
  expect((await db.select().from(users).where(eq(users.id, fx.users[0]!)))).toHaveLength(1);
  const client = await pgDb.pool.connect();
  try {
    const cdb = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
    expect(verifyBallotProof((await getBallotProof(cdb, lotteryId))!)).toEqual({ valid: true });
  } finally {
    client.release();
  }
}

describe('ballot PostgreSQL integration tests', () => {
  it('handles 23505 orders_lottery_entry_paid_unique cleanly in a second transaction without 25P02', testUniquePaidConflictRecovery);
  it('blocks price changes and early close during active lottery and calls onGeneralSaleOpened atomically on expiry', testAdminLocksAndGeneralSaleHook);
  it('keeps real ballots isolated from demo reset on real PostgreSQL', testDemoResetIsolationAndSecondConnection);
});
