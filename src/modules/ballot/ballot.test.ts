import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { auditLogs, lotteries, lotteryEntries, outbox, raceDays, raceDayStands } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { changeRaceDayStatus, updateStandPrices } from '@/modules/admin';
import { findBestSeats, getRaceDayAvailability, holdGeneral, holdSeats } from '@/modules/booking';
import {
  createLottery,
  drawDueLotteries,
  drawLottery,
  getAdminLotteryDetail,
  getBallotProof,
  openScheduledLotteries,
  submitBallotEntry,
  verifyBallotProof,
  withdrawBallotEntry,
} from './index';
import {
  dbNow,
  seedBallotWorld,
  shiftLotteryPastClose,
  shiftRaceDayCutoffPassed,
  TEST_BALLOT_ROTATED,
  TEST_BALLOT_SECRET,
  type BallotTestWorld,
} from './ballot-test-fixtures';

let db: Db;
let fx: BallotTestWorld;

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedBallotWorld(db);
});

async function testCreatePreconditionsAndDefaultClaimHours() {
  const now = await dbNow(db);
  const opens = new Date(now.getTime() + 60_000);
  const closes = new Date(now.getTime() + 3_600_000);

  await db.update(raceDays).set({ status: 'draft' }).where(eq(raceDays.id, fx.raceDayId));
  expect(await createLottery(db, fx.admin, { raceDayId: fx.raceDayId, registrationOpensAt: opens, registrationClosesAt: closes }, { masterSecret: TEST_BALLOT_SECRET })).toEqual({ ok: false, error: 'INVALID_STATUS' });
  await db.update(raceDays).set({ status: 'on_sale' }).where(eq(raceDays.id, fx.raceDayId));

  expect(await createLottery(db, fx.admin, { raceDayId: fx.raceDayId, registrationOpensAt: closes, registrationClosesAt: opens }, { masterSecret: TEST_BALLOT_SECRET })).toEqual({ ok: false, error: 'INVALID_WINDOW' });
  expect(await createLottery(db, fx.admin, { raceDayId: fx.raceDayId, registrationOpensAt: opens, registrationClosesAt: new Date(now.getTime() + 15 * 86_400_000) }, { masterSecret: TEST_BALLOT_SECRET })).toEqual({ ok: false, error: 'INVALID_WINDOW' });

  await db.delete(raceDayStands).where(eq(raceDayStands.raceDayId, fx.raceDayId));
  expect(await createLottery(db, fx.admin, { raceDayId: fx.raceDayId, registrationOpensAt: opens, registrationClosesAt: closes }, { masterSecret: TEST_BALLOT_SECRET })).toEqual({ ok: false, error: 'NO_PRICES' });
  await db.insert(raceDayStands).values({ raceDayId: fx.raceDayId, standId: fx.finishStandId, venueId: fx.venueId, priceMinor: 10000, currency: 'JPY' });

  await db.execute(sql`UPDATE settings SET value = '72'::jsonb WHERE key = 'ballot_claim_hours'`);
  const created = await createLottery(db, fx.admin, { raceDayId: fx.raceDayId, registrationOpensAt: opens, registrationClosesAt: closes }, { masterSecret: TEST_BALLOT_SECRET });
  expect(created.ok).toBe(true);
  if (!created.ok) return;
  const [row] = await db.select().from(lotteries).where(eq(lotteries.id, created.value.lotteryId));
  expect(row?.claimWindowHours).toBe(72);

  expect(await createLottery(db, fx.admin, { raceDayId: fx.raceDayId, registrationOpensAt: opens, registrationClosesAt: closes }, { masterSecret: TEST_BALLOT_SECRET })).toEqual({ ok: false, error: 'LOTTERY_ALREADY_EXISTS' });

  const logs = await db.select().from(auditLogs);
  expect(JSON.stringify(logs)).not.toContain(row!.seedSecretCiphertext);
  const detail = await getAdminLotteryDetail(db, fx.admin, fx.raceDayId);
  expect(detail.ok).toBe(true);
  expect(JSON.stringify(detail)).not.toContain(row!.seedSecretCiphertext);
}

async function testExistingOrdersAndRegularSaleBlock() {
  const preHold = await holdSeats(db, { userId: fx.users[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
  expect(preHold.ok).toBe(true);
  const now = await dbNow(db);
  expect(await createLottery(db, fx.admin, {
    raceDayId: fx.raceDayId,
    registrationOpensAt: new Date(now.getTime() - 60_000),
    registrationClosesAt: new Date(now.getTime() + 3_600_000),
  }, { masterSecret: TEST_BALLOT_SECRET })).toEqual({ ok: false, error: 'HAS_EXISTING_ORDERS' });

  await db.execute(sql`DELETE FROM seat_claims`);
  await db.execute(sql`DELETE FROM order_items`);
  await db.execute(sql`DELETE FROM orders`);
  const created = await createLottery(db, fx.admin, {
    raceDayId: fx.raceDayId,
    registrationOpensAt: new Date(now.getTime() + 60_000),
    registrationClosesAt: new Date(now.getTime() + 3_600_000),
  }, { masterSecret: TEST_BALLOT_SECRET });
  expect(created.ok).toBe(true);
  if (!created.ok) return;

  expect(await holdSeats(db, { userId: fx.users[1]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], locale: 'en' })).toMatchObject({ ok: false, error: { code: 'BALLOT_ONLY' } });
  expect(await holdGeneral(db, { userId: fx.users[1]!, raceDayId: fx.raceDayId, standId: fx.standingStandId, count: 1, locale: 'en' })).toMatchObject({ ok: false, error: { code: 'BALLOT_ONLY' } });
  expect(await findBestSeats(db, { raceDayId: fx.raceDayId, count: 2 })).toBeNull();
  expect((await getRaceDayAvailability(db, { slug: fx.raceDaySlug }))?.salesStatus).toBe('ballot_only');
  expect(await updateStandPrices(db, fx.admin, { raceDayId: fx.raceDayId, expectedVersion: 1, prices: [{ standId: fx.finishStandId, priceMinor: 12000 }] })).toEqual({ ok: false, error: 'LOTTERY_ACTIVE' });
  expect(await changeRaceDayStatus(db, fx.admin, { raceDayId: fx.raceDayId, from: 'on_sale', to: 'closed' })).toEqual({ ok: false, error: 'LOTTERY_ACTIVE' });

  await db.execute(sql`UPDATE lotteries SET registration_opens_at = clock_timestamp() - interval '1 minute' WHERE id = ${created.value.lotteryId}`);
  expect(await openScheduledLotteries(db)).toBe(1);
  const [afterOpen] = await db.select({ status: lotteries.status }).from(lotteries).where(eq(lotteries.id, created.value.lotteryId));
  expect(afterOpen?.status).toBe('open');
}

async function testEntriesRateLimitKeyRotationAndProof() {
  const now = await dbNow(db);
  const created = await createLottery(db, fx.admin, {
    raceDayId: fx.raceDayId,
    registrationOpensAt: new Date(now.getTime() - 60_000),
    registrationClosesAt: new Date(now.getTime() + 3_600_000),
  }, { masterSecret: TEST_BALLOT_SECRET });
  if (!created.ok) throw new Error('create failed');
  const lotteryId = created.value.lotteryId;

  expect(await submitBallotEntry(db, { userId: fx.unverifiedUser, lotteryId, standId: fx.finishStandId, quantity: 1 })).toEqual({ ok: false, error: 'EMAIL_NOT_VERIFIED' });
  expect(await submitBallotEntry(db, { userId: fx.users[0]!, lotteryId, standId: fx.otherStandId, quantity: 1 })).toEqual({ ok: false, error: 'INVALID_STAND' });
  expect(await submitBallotEntry(db, { userId: fx.users[0]!, lotteryId, standId: fx.finishStandId, quantity: 7 })).toEqual({ ok: false, error: 'INVALID_QUANTITY' });

  for (let i = 0; i < 10; i++) {
    const sub = await submitBallotEntry(db, { userId: fx.users[5]!, lotteryId, standId: fx.finishStandId, quantity: 1 });
    expect(sub.ok).toBe(true);
    if (!sub.ok) return;
    expect((await withdrawBallotEntry(db, { userId: fx.users[5]!, entryId: sub.value.entryId })).ok).toBe(true);
  }
  expect(await submitBallotEntry(db, { userId: fx.users[5]!, lotteryId, standId: fx.finishStandId, quantity: 1 })).toEqual({ ok: false, error: 'TOO_MANY_REQUESTS' });

  await submitBallotEntry(db, { userId: fx.users[0]!, lotteryId, standId: fx.finishStandId, quantity: 4 });
  await submitBallotEntry(db, { userId: fx.users[1]!, lotteryId, standId: fx.finishStandId, quantity: 4 });
  await submitBallotEntry(db, { userId: fx.users[2]!, lotteryId, standId: fx.standingStandId, quantity: 2 });
  expect(await getBallotProof(db, lotteryId)).toBeNull();
  expect(await drawLottery(db, fx.admin, lotteryId, { masterSecrets: [TEST_BALLOT_ROTATED, TEST_BALLOT_SECRET] })).toEqual({ ok: false, error: 'REGISTRATION_STILL_OPEN' });

  await shiftLotteryPastClose(db, lotteryId);
  const drawn = await drawLottery(db, fx.admin, lotteryId, { masterSecrets: [TEST_BALLOT_ROTATED, TEST_BALLOT_SECRET] });
  expect(drawn.ok).toBe(true);
  if (!drawn.ok) return;
  expect(drawn.value.status).toBe('claim_window');
  expect(await drawLottery(db, fx.admin, lotteryId, { masterSecrets: [TEST_BALLOT_SECRET] })).toEqual({ ok: false, error: 'ALREADY_DRAWN' });

  const proof = await getBallotProof(db, lotteryId);
  expect(proof).not.toBeNull();
  expect(verifyBallotProof(proof!)).toEqual({ valid: true });
  expect(JSON.stringify(proof)).not.toMatch(/userId|user_id|email|orderId|seedSecretCiphertext|seed_secret_ciphertext/);
}

async function testDrawImmediatelyExpiredAfterSalesClosed() {
  const now = await dbNow(db);
  const created = await createLottery(db, fx.admin, {
    raceDayId: fx.raceDayId,
    registrationOpensAt: new Date(now.getTime() - 60_000),
    registrationClosesAt: new Date(now.getTime() + 3_600_000),
  }, { masterSecret: TEST_BALLOT_SECRET });
  if (!created.ok) throw new Error('create failed');
  const lotteryId = created.value.lotteryId;
  await submitBallotEntry(db, { userId: fx.users[0]!, lotteryId, standId: fx.standingStandId, quantity: 2 });
  await shiftLotteryPastClose(db, lotteryId);
  await shiftRaceDayCutoffPassed(db, fx.raceDayId);

  expect(await drawDueLotteries(db, [TEST_BALLOT_SECRET])).toBe(1);
  const [lottery] = await db.select().from(lotteries).where(eq(lotteries.id, lotteryId));
  expect(lottery?.status).toBe('completed');
  expect(lottery?.claimEndsAt).not.toBeNull();

  const [entry] = await db.select().from(lotteryEntries).where(eq(lotteryEntries.lotteryId, lotteryId));
  expect(entry?.status).toBe('expired');
  expect(entry?.claimExpiresAt).not.toBeNull();

  const mails = await db.select().from(outbox);
  expect(mails).toHaveLength(1);
  expect(mails[0]?.kind).toBe('ballot_lost_mail');
  expect(mails[0]?.payload.reason).toBe('sales_closed');
  expect(verifyBallotProof((await getBallotProof(db, lotteryId))!)).toEqual({ valid: true });
}

describe('createLottery, entries, draw, proof, and regular-sale blocking', () => {
  it('validates createLottery preconditions and uses settings ballot_claim_hours by default', testCreatePreconditionsAndDefaultClaimHours);
  it('rejects createLottery when existing orders exist and blocks normal sales while ballot runs', testExistingOrdersAndRegularSaleBlock);
  it('enforces entry rules, rate limit, key rotation draw, and public proof without PII', testEntriesRateLimitKeyRotationAndProof);
  it('draws immediately expired when claim_ends_at <= now and sends sales_closed mail', testDrawImmediatelyExpiredAfterSalesClosed);
});
