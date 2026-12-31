import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { auditLogs, lotteries, lotteryEntries, outbox, raceDays, users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { adminCancelRaceDay } from '@/modules/admin';
import { runDemoReset } from '@/modules/demo';
import { enableDemoModeForTest } from '@/modules/demo/demo-test-fixtures';
import { createOutboxHandlers } from '@/modules/mail';

enableDemoModeForTest();
import { runOutbox } from '@/modules/outbox';
import { createSimulatorGateway } from '@/modules/payments';
import {
  createLottery,
  drawLottery,
  getBallotProof,
  holdBallotSeats,
  submitBallotEntry,
  verifyBallotProof,
} from './index';
import {
  dbNow,
  insertDemoLotterySql,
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

async function testDemoAdminCreateLotteryBlocked() {
  const now = await dbNow(db);
  const res = await createLottery(db, fx.demoAdmin, {
    raceDayId: fx.raceDayId,
    registrationOpensAt: new Date(now.getTime() - 60_000),
    registrationClosesAt: new Date(now.getTime() + 3_600_000),
  }, { masterSecret: TEST_BALLOT_SECRET });
  expect(res).toEqual({ ok: false, error: 'DEMO_READ_ONLY' });
  expect(await db.select().from(lotteries)).toHaveLength(0);
  expect(await db.select().from(auditLogs)).toHaveLength(0);
}

async function testDemoIsolationAndReset() {
  const now = await dbNow(db);
  const created = await insertDemoLotterySql(db, {
    raceDayId: fx.raceDayId,
    registrationOpensAt: new Date(now.getTime() - 60_000),
    registrationClosesAt: new Date(now.getTime() + 3_600_000),
    masterSecret: TEST_BALLOT_SECRET,
  });
  const demoLotteryId = created.lotteryId;

  expect(await submitBallotEntry(db, { userId: fx.users[0]!, lotteryId: demoLotteryId, standId: fx.finishStandId, quantity: 1 })).toEqual({ ok: false, error: 'FORBIDDEN' });
  const demoEntry = await submitBallotEntry(db, { userId: fx.demoUser, lotteryId: demoLotteryId, standId: fx.finishStandId, quantity: 1 });
  expect(demoEntry.ok).toBe(true);
  if (!demoEntry.ok) return;

  await shiftLotteryPastClose(db, demoLotteryId);
  expect((await drawLottery(db, fx.demoAdmin, demoLotteryId, { masterSecrets: [TEST_BALLOT_SECRET] })).ok).toBe(true);

  const activeHold = await holdBallotSeats(db, { userId: fx.demoUser, entryId: demoEntry.value.entryId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
  expect(activeHold.ok).toBe(true);
  if (!activeHold.ok) return;
  const r1 = await runDemoReset(db, { demoMode: true, dataDir: null });
  expect(r1.ok).toBe(true);
  expect(await db.select().from(lotteries)).toHaveLength(1);

  await db.execute(sql`UPDATE orders SET expires_at = clock_timestamp() - interval '1 minute' WHERE id = ${activeHold.value.orderId}`);
  const r2 = await runDemoReset(db, { demoMode: true, dataDir: null });
  expect(r2.ok).toBe(true);
  expect(await db.select().from(lotteries)).toHaveLength(0);
  expect(await db.select().from(lotteryEntries)).toHaveLength(0);
}

async function testDemoAdminBlockedFromRealBallot() {
  const now = await dbNow(db);
  const created = await createLottery(db, fx.admin, {
    raceDayId: fx.raceDayId,
    registrationOpensAt: new Date(now.getTime() - 60_000),
    registrationClosesAt: new Date(now.getTime() + 3_600_000),
  }, { masterSecret: TEST_BALLOT_SECRET });
  if (!created.ok) throw new Error('create failed');
  const lotteryId = created.value.lotteryId;
  expect(await submitBallotEntry(db, { userId: fx.demoUser, lotteryId, standId: fx.finishStandId, quantity: 1 })).toEqual({ ok: false, error: 'FORBIDDEN' });
  expect((await submitBallotEntry(db, { userId: fx.users[0]!, lotteryId, standId: fx.finishStandId, quantity: 1 })).ok).toBe(true);
  await shiftLotteryPastClose(db, lotteryId);
  expect(await drawLottery(db, fx.demoAdmin, lotteryId, { masterSecrets: [TEST_BALLOT_SECRET] })).toEqual({ ok: false, error: 'DEMO_READ_ONLY' });
  expect(await adminCancelRaceDay(db, fx.demoAdmin, { raceDayId: fx.raceDayId, confirmVenueName: 'Tokyo Racecourse', note: 'blocked' })).toEqual({ ok: false, error: 'DEMO_READ_ONLY' });
  expect((await db.select().from(raceDays).where(eq(raceDays.id, fx.raceDayId)))[0]?.status).toBe('on_sale');

  const r = await runDemoReset(db, { demoMode: true, dataDir: null });
  expect(r.ok).toBe(true);
  expect(await db.select().from(lotteries)).toHaveLength(1);
  expect(await db.select().from(lotteryEntries)).toHaveLength(1);
}

async function testMailsDeletedUserAndCliChecker() {
  const now = await dbNow(db);
  const created = await createLottery(db, fx.admin, {
    raceDayId: fx.raceDayId,
    registrationOpensAt: new Date(now.getTime() - 60_000),
    registrationClosesAt: new Date(now.getTime() + 3_600_000),
  }, { masterSecret: TEST_BALLOT_SECRET });
  if (!created.ok) throw new Error('create failed');
  const lotteryId = created.value.lotteryId;
  await submitBallotEntry(db, { userId: fx.users[0]!, lotteryId, standId: fx.finishStandId, quantity: 1 });
  await submitBallotEntry(db, { userId: fx.users[1]!, lotteryId, standId: fx.finishStandId, quantity: 1 });
  await submitBallotEntry(db, { userId: fx.users[2]!, lotteryId, standId: fx.finishStandId, quantity: 1 });
  await shiftLotteryPastClose(db, lotteryId);
  expect((await drawLottery(db, fx.admin, lotteryId, { masterSecrets: [TEST_BALLOT_SECRET] })).ok).toBe(true);

  await db.delete(users).where(eq(users.id, fx.users[2]!));
  const sent: Array<{ to: string; subject: string }> = [];
  const handlers = createOutboxHandlers({
    db,
    mailer: { async send(mail) { sent.push({ to: mail.to, subject: mail.subject }); } },
    gateways: { simulator: createSimulatorGateway({ secret: 's'.repeat(32), siteUrl: 'http://localhost:3000' }) },
    siteUrl: 'http://localhost:3000',
    verifySecret: 'v'.repeat(32),
    authSecret: 'a'.repeat(32),
  });
  const res = await runOutbox(db, handlers, { limit: 20 });
  expect(res.failed).toBe(0);
  expect(sent).toHaveLength(2);
  expect((await db.select().from(outbox)).every((o) => o.doneAt !== null)).toBe(true);

  const proof = await getBallotProof(db, lotteryId);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-proof-'));
  const tmpFile = path.join(tmpDir, 'proof.json');
  try {
    fs.writeFileSync(tmpFile, JSON.stringify(proof));
    const out = execFileSync(process.execPath, ['scripts/verify-ballot.mjs', tmpFile], { encoding: 'utf8' });
    expect(JSON.parse(out)).toEqual({ valid: true });

    fs.writeFileSync(tmpFile, JSON.stringify({ ...proof!, seedRevealed: '0'.repeat(64) }));
    expect(() => execFileSync(process.execPath, ['scripts/verify-ballot.mjs', tmpFile], { encoding: 'utf8' })).toThrow();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function testProtectedDemoLotteryKeepsSiblingProofValid() {
  const now = await dbNow(db);
  await db.insert(users).values({
    id: 'u-demo-2',
    name: 'Demo Customer 2',
    email: 'u-demo-2@demo.invalid',
    emailVerified: true,
    role: 'customer',
    locale: 'en',
    isDemo: true,
    demoKind: 'customer',
    demoExpiresAt: new Date(now.getTime() - 60_000),
  });
  const created = await insertDemoLotterySql(db, {
    raceDayId: fx.raceDayId,
    registrationOpensAt: new Date(now.getTime() - 60_000),
    registrationClosesAt: new Date(now.getTime() + 3_600_000),
    masterSecret: TEST_BALLOT_SECRET,
  });
  const demoLotteryId = created.lotteryId;
  const e1 = await submitBallotEntry(db, { userId: fx.demoUser, lotteryId: demoLotteryId, standId: fx.finishStandId, quantity: 1 });
  const e2 = await submitBallotEntry(db, { userId: 'u-demo-2', lotteryId: demoLotteryId, standId: fx.finishStandId, quantity: 1 });
  if (!e1.ok || !e2.ok) throw new Error('entry failed');

  await shiftLotteryPastClose(db, demoLotteryId);
  expect((await drawLottery(db, fx.demoAdmin, demoLotteryId, { masterSecrets: [TEST_BALLOT_SECRET] })).ok).toBe(true);
  const activeHold = await holdBallotSeats(db, { userId: fx.demoUser, entryId: e1.value.entryId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
  if (!activeHold.ok) throw new Error('hold failed');

  // Reset must preserve BOTH entries & sibling demo user so the surviving lottery's proof stays valid
  const r1 = await runDemoReset(db, { demoMode: true, dataDir: null });
  expect(r1.ok).toBe(true);
  if (r1.ok) expect(r1.value.skippedActiveCheckouts).toBe(1);
  expect(await db.select().from(lotteries)).toHaveLength(1);
  expect(await db.select().from(lotteryEntries)).toHaveLength(2);
  expect(verifyBallotProof((await getBallotProof(db, demoLotteryId))!)).toEqual({ valid: true });

  // Once E1's checkout expires, the next reset cleans up the lottery, both entries, and the expired demo user
  await db.execute(sql`UPDATE orders SET expires_at = clock_timestamp() - interval '1 minute' WHERE id = ${activeHold.value.orderId}`);
  const r2 = await runDemoReset(db, { demoMode: true, dataDir: null });
  expect(r2.ok).toBe(true);
  expect(await db.select().from(lotteries)).toHaveLength(0);
  expect(await db.select().from(lotteryEntries)).toHaveLength(0);
}

describe('ballot demo isolation, nightly reset, mails, and standalone CLI checker', () => {
  it('blocks demo admin from creating a lottery without inserting lottery or audit rows', testDemoAdminCreateLotteryBlocked);
  it('isolates demo and real ballots and cleans demo ballots on nightly reset', testDemoIsolationAndReset);
  it('preserves sibling entries and proof validity on a protected demo lottery during reset', testProtectedDemoLotteryKeepsSiblingProofValid);
  it('blocks demo admin from drawing real lottery or cancelling race day with real ballot', testDemoAdminBlockedFromRealBallot);
  it('delivers ballot mails in en/ja/vi, skips deleted users, and passes scripts/verify-ballot.mjs CLI', testMailsDeletedUserAndCliChecker);
});
