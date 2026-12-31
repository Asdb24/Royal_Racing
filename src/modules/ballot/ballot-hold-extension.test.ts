import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import {
  lotteries,
  orders,
  raceDays,
  raceDayStands,
  seats,
  stands,
  users,
  venues,
} from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { extendHold, holdSeats } from '@/modules/booking';
import { enableDemoModeForTest } from '@/modules/demo/demo-test-fixtures';
import type { Viewer } from '@/modules/identity';
import { settlePayment } from '@/modules/payments';
import { createLottery, drawLottery, getAdminLotteryDetail, submitBallotEntry } from './index';
import { dbNow, insertOpenPayment, shiftLotteryPastClose, TEST_BALLOT_SECRET } from './ballot-test-fixtures';

enableDemoModeForTest();

let db: Db;
let raceDayId: number;
let standId: number;
let seatIds: number[];
let admin: Viewer;

beforeEach(async () => {
  db = await createTestDb();
  const now = await dbNow(db);
  const exp = new Date(now.getTime() + 86_400_000);
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo-ballot-hold', nameEn: 'Tokyo', nameJa: '東京競馬場', country: 'JP',
    region: 'Tokyo', timezone: 'Asia/Tokyo', lat: 35.66, lng: 139.48,
    surface: ['turf'], direction: 'left', disciplines: ['gallop'], organiser: 'JRA',
    status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [stand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 4, covered: true, trackView: 'finish',
  }).returning();
  standId = stand!.id;
  // A1 (wheelchair), A2 (companion), A3 (standard), A4 (standard)
  const insertedSeats = await db.insert(seats).values([
    { standId, block: 1, row: 'A', number: 1, type: 'wheelchair' },
    { standId, block: 1, row: 'A', number: 2, type: 'companion' },
    { standId, block: 1, row: 'A', number: 3, type: 'standard' },
    { standId, block: 1, row: 'A', number: 4, type: 'standard' },
  ]).returning({ id: seats.id });
  seatIds = insertedSeats.map((s) => s.id);
  const [day] = await db.insert(raceDays).values({
    slug: 'tokyo-ballot-hold-day', venueId: venue!.id, onDate: '2027-05-30',
    firstRaceAt: new Date(now.getTime() + 10 * 86_400_000), status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  raceDayId = day!.id;
  await db.insert(raceDayStands).values({
    raceDayId, standId, venueId: venue!.id, priceMinor: 10000, currency: 'JPY',
  });
  admin = { id: 'adm-real', name: 'Admin', email: 'adm@example.com', emailVerified: true, role: 'admin', locale: 'en', isDemo: false };
  await db.insert(users).values([
    { id: admin.id, name: admin.name, email: admin.email, emailVerified: true, role: 'admin', locale: 'en' },
    { id: 'u-demo', name: 'Demo', email: 'demo@demo.invalid', emailVerified: true, role: 'customer', locale: 'en', isDemo: true, demoKind: 'customer', demoExpiresAt: exp },
    { id: 'u-real', name: 'Real', email: 'real@example.com', emailVerified: true, role: 'customer', locale: 'en', isDemo: false },
  ]);
});

describe('regular holds cannot extend while a ballot blocks regular sale, but can pay', () => {
  it('blocks extendHold for both demo and real regular holds while ballot is active, while settlePayment succeeds', async () => {
    const demoHold = await holdSeats(db, { userId: 'u-demo', raceDayId, seatIds: [seatIds[2]!], locale: 'en' });
    expect(demoHold.ok).toBe(true);
    if (!demoHold.ok) return;

    const now = await dbNow(db);
    const created = await createLottery(db, admin, {
      raceDayId,
      registrationOpensAt: new Date(now.getTime() - 60_000),
      registrationClosesAt: new Date(now.getTime() + 3_600_000),
    }, { masterSecret: TEST_BALLOT_SECRET });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    expect(await extendHold(db, { userId: 'u-demo', orderId: demoHold.value.orderId })).toEqual({
      ok: false, error: 'BALLOT_ACTIVE',
    });

    // Simulate a pre-existing real regular hold as well (defensive coverage).
    const [realOrder] = await db.insert(orders).values({
      code: 'RR2345678C', userId: 'u-real', raceDayId, status: 'pending',
      currency: 'JPY', totalMinor: 10000, locale: 'en', isDemo: false,
      expiresAt: new Date(now.getTime() + 600_000),
    }).returning();
    expect(await extendHold(db, { userId: 'u-real', orderId: realOrder!.id })).toEqual({
      ok: false, error: 'BALLOT_ACTIVE',
    });

    // Paying within the existing hold window still succeeds.
    await insertOpenPayment(db, demoHold.value.orderId, 'pg-p27-demo', demoHold.value.totalMinor);
    const settled = await settlePayment(db, {
      gateway: 'simulator', eventId: 'ev-p27-demo', gatewayRef: 'pg-p27-demo',
      type: 'succeeded', amountMinor: demoHold.value.totalMinor, currency: 'JPY',
      chargeRef: 'ch-p27-demo', paidAt: now,
    });
    expect(settled).toBe('PAID');

    // Once ballot completes, extending a regular hold is allowed again.
    await db.update(lotteries).set({ status: 'completed', drawnAt: now, seedRevealed: 'a'.repeat(64), entriesDigest: 'b'.repeat(64), standCapacities: { [String(standId)]: 2 } }).where(eq(lotteries.id, created.value.lotteryId));
    expect((await extendHold(db, { userId: 'u-real', orderId: realOrder!.id })).ok).toBe(true);
  });
});

describe('getAdminLotteryDetail reflects buyable capacity before draw and snapshot after draw', () => {
  it('excludes demo-occupied and orphaned companion seats before draw, then returns stand_capacities snapshot', async () => {
    // Demo guest holds wheelchair A1 -> companion A2 becomes orphaned; buyable seats left = A3, A4 (2).
    const demoHold = await holdSeats(db, { userId: 'u-demo', raceDayId, seatIds: [seatIds[0]!], locale: 'en' });
    expect(demoHold.ok).toBe(true);

    const now = await dbNow(db);
    const created = await createLottery(db, admin, {
      raceDayId,
      registrationOpensAt: new Date(now.getTime() - 60_000),
      registrationClosesAt: new Date(now.getTime() + 3_600_000),
    }, { masterSecret: TEST_BALLOT_SECRET });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const preDraw = await getAdminLotteryDetail(db, admin, raceDayId);
    expect(preDraw.ok && preDraw.value?.stands[0]?.capacity).toBe(2);

    // Draw snapshots stand_capacities; even after demo hold disappears, detail keeps the snapshot.
    await submitBallotEntry(db, { userId: 'u-real', lotteryId: created.value.lotteryId, standId, quantity: 1 });
    await shiftLotteryPastClose(db, created.value.lotteryId);
    await db.execute(sql`UPDATE lotteries SET stand_capacities = NULL WHERE id = ${created.value.lotteryId}`);
    const drawn = await drawLottery(db, admin, created.value.lotteryId, { masterSecrets: [TEST_BALLOT_SECRET] });
    expect(drawn.ok).toBe(true);

    const [lotRow] = await db.select({ caps: lotteries.standCapacities }).from(lotteries).where(eq(lotteries.id, created.value.lotteryId));
    const expectedCap = lotRow?.caps?.[String(standId)];
    await db.execute(sql`DELETE FROM seat_claims`);

    const postDraw = await getAdminLotteryDetail(db, admin, raceDayId);
    expect(postDraw.ok && postDraw.value?.stands[0]?.capacity).toBe(expectedCap);
  });

  it('shows the number of seats the draw will really hand out while the wheelchair seat is free', async () => {
    const now = await dbNow(db);
    const created = await createLottery(db, admin, {
      raceDayId,
      registrationOpensAt: new Date(now.getTime() - 60_000),
      registrationClosesAt: new Date(now.getTime() + 3_600_000),
    }, { masterSecret: TEST_BALLOT_SECRET });
    if (!created.ok) throw new Error(created.error);
    const shown = await getAdminLotteryDetail(db, admin, raceDayId);
    await submitBallotEntry(db, { userId: 'u-real', lotteryId: created.value.lotteryId, standId, quantity: 1 });
    await shiftLotteryPastClose(db, created.value.lotteryId);
    expect((await drawLottery(db, admin, created.value.lotteryId, { masterSecrets: [TEST_BALLOT_SECRET] })).ok).toBe(true);
    const [row] = await db.select({ caps: lotteries.standCapacities }).from(lotteries).where(eq(lotteries.id, created.value.lotteryId));
    expect(row?.caps?.[String(standId)]).toBe(3);
    expect(shown.ok && shown.value?.stands[0]?.capacity).toBe(3);
  });
});
