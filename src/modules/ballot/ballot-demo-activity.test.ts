import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import {
  lotteries,
  lotteryEntries,
  orderItems,
  orders,
  outbox,
  raceDays,
  raceDayStands,
  seatClaims,
  seats,
  stands,
  users,
  venues,
  waitlistEntries,
} from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { holdGeneral, holdSeats } from '@/modules/booking';
import { settlePayment } from '@/modules/payments';
import type { Viewer } from '@/modules/identity';
import {
  createLottery,
  drawLottery,
  getBallotProof,
  holdBallotGeneral,
  holdBallotSeats,
  submitBallotEntry,
  verifyBallotProof,
} from './index';
import {
  dbNow,
  insertOpenPayment,
  shiftLotteryPastClose,
  TEST_BALLOT_SECRET,
} from './ballot-test-fixtures';

interface SmallWorld {
  venueId: number;
  raceDayId: number;
  finishStandId: number;
  standingStandId: number;
  finishSeats: [number, number];
  standingSeats: [number, number];
  admin: Viewer;
  users: [string, string];
  demoUser: string;
}

let db: Db;
let fx: SmallWorld;

async function seedSmallWorld(targetDb: Db): Promise<SmallWorld> {
  const now = await dbNow(targetDb);
  const [venue] = await targetDb.insert(venues).values({
    slug: 'tokyo-demo-act', nameEn: 'Tokyo Racecourse', nameJa: '東京競馬場',
    country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo', lat: 35.66, lng: 139.48,
    surface: ['turf'], direction: 'left', disciplines: ['gallop'], organiser: 'JRA',
    status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [finishStand] = await targetDb.insert(stands).values({
    venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 2, covered: true, trackView: 'finish',
  }).returning();
  const [standingStand] = await targetDb.insert(stands).values({
    venueId: venue!.id, code: 'standing', kind: 'general', capacity: 2, covered: false, trackView: 'rail',
  }).returning();
  const finishRows = await targetDb.insert(seats).values([
    { standId: finishStand!.id, block: 1, row: 'A', number: 1, type: 'standard' },
    { standId: finishStand!.id, block: 1, row: 'A', number: 2, type: 'standard' },
  ]).returning({ id: seats.id });
  const standingRows = await targetDb.insert(seats).values([
    { standId: standingStand!.id, block: 1, row: 'G', number: 1, type: 'standard' },
    { standId: standingStand!.id, block: 1, row: 'G', number: 2, type: 'standard' },
  ]).returning({ id: seats.id });
  const [day] = await targetDb.insert(raceDays).values({
    slug: 'tokyo-demo-ballot', venueId: venue!.id, onDate: '2027-05-30',
    firstRaceAt: new Date(now.getTime() + 10 * 86_400_000),
    status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  await targetDb.insert(raceDayStands).values([
    { raceDayId: day!.id, standId: finishStand!.id, venueId: venue!.id, priceMinor: 10000, currency: 'JPY' },
    { raceDayId: day!.id, standId: standingStand!.id, venueId: venue!.id, priceMinor: 2000, currency: 'JPY' },
  ]);
  const admin: Viewer = {
    id: 'adm-real', name: 'Real Admin', email: 'adm@example.com',
    emailVerified: true, role: 'admin', locale: 'en', isDemo: false,
  };
  const exp = new Date(now.getTime() + 86_400_000);
  await targetDb.insert(users).values([
    { id: admin.id, name: admin.name, email: admin.email, emailVerified: true, role: 'admin', locale: 'en' },
    { id: 'u-demo', name: 'Demo Guest', email: 'u-demo@demo.invalid', emailVerified: true, role: 'customer', locale: 'en', isDemo: true, demoKind: 'customer', demoExpiresAt: exp },
    { id: 'u1', name: 'Real One', email: 'u1@example.com', emailVerified: true, role: 'customer', locale: 'en' },
    { id: 'u2', name: 'Real Two', email: 'u2@example.com', emailVerified: true, role: 'customer', locale: 'en' },
  ]);
  return {
    venueId: venue!.id,
    raceDayId: day!.id,
    finishStandId: finishStand!.id,
    standingStandId: standingStand!.id,
    finishSeats: [finishRows[0]!.id, finishRows[1]!.id],
    standingSeats: [standingRows[0]!.id, standingRows[1]!.id],
    admin,
    users: ['u1', 'u2'],
    demoUser: 'u-demo',
  };
}

async function createOpenBallotForDay() {
  const now = await dbNow(db);
  return createLottery(db, fx.admin, {
    raceDayId: fx.raceDayId,
    registrationOpensAt: new Date(now.getTime() - 60_000),
    registrationClosesAt: new Date(now.getTime() + 3_600_000),
  }, { masterSecret: TEST_BALLOT_SECRET });
}

async function payHeldOrder(orderId: number, totalMinor: number, ref: string) {
  await insertOpenPayment(db, orderId, ref, totalMinor);
  const res = await settlePayment(db, {
    gateway: 'simulator', eventId: `ev-${ref}`, gatewayRef: ref,
    type: 'succeeded', amountMinor: totalMinor, currency: 'JPY',
    chargeRef: `ch-${ref}`, paidAt: await dbNow(db),
  });
  expect(res).toBe('PAID');
}

async function holdAndOptionallyPay(userId: string, seatIds: number[], payRef?: string) {
  const held = await holdSeats(db, { userId, raceDayId: fx.raceDayId, seatIds, locale: 'en' });
  if (!held.ok) throw new Error(`hold failed: ${JSON.stringify(held.error)}`);
  if (payRef) await payHeldOrder(held.value.orderId, held.value.totalMinor, payRef);
  return held.value;
}

async function setupDrawWithTwoEntrants(standId: number) {
  const created = await createOpenBallotForDay();
  expect(created.ok).toBe(true);
  if (!created.ok) throw new Error(`create failed: ${created.error}`);
  const lotteryId = created.value.lotteryId;
  const e1 = await submitBallotEntry(db, { userId: fx.users[0], lotteryId, standId, quantity: 1 });
  const e2 = await submitBallotEntry(db, { userId: fx.users[1], lotteryId, standId, quantity: 1 });
  if (!e1.ok || !e2.ok) throw new Error('entry failed');
  await shiftLotteryPastClose(db, lotteryId);
  const drawn = await drawLottery(db, fx.admin, lotteryId, { masterSecrets: [TEST_BALLOT_SECRET] });
  expect(drawn.ok).toBe(true);
  if (!drawn.ok) throw new Error(`draw failed: ${drawn.error}`);
  const entries = await db.select().from(lotteryEntries).where(eq(lotteryEntries.lotteryId, lotteryId));
  return { lotteryId, drawn: drawn.value, entries };
}

async function seedRawWaitlistEntry(userId: string, isDemo: boolean) {
  const [wl] = await db.insert(waitlistEntries).values({
    raceDayId: fx.raceDayId,
    standId: fx.finishStandId,
    venueId: fx.venueId,
    userId,
    quantity: 1,
    status: 'waiting',
    currency: 'JPY',
    isDemo,
  }).returning({ id: waitlistEntries.id });
  return wl!.id;
}

beforeEach(async () => {
  vi.stubEnv('DEMO_MODE', 'true');
  db = await createTestDb();
  fx = await seedSmallWorld(db);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function testDemoOnlyActivityAllowsCreate() {
  const held = await holdAndOptionallyPay(fx.demoUser, [fx.finishSeats[0]]);
  await db.update(orders).set({ status: 'cancelled' }).where(eq(orders.id, held.orderId));
  await db.execute(sql`DELETE FROM seat_claims WHERE order_id = ${held.orderId}`);
  const res = await createOpenBallotForDay();
  expect(res.ok).toBe(true);
}

async function testDemoWaitlistAllowsCreate() {
  await seedRawWaitlistEntry(fx.demoUser, true);
  const res = await createOpenBallotForDay();
  expect(res.ok).toBe(true);
}

async function testDemoHeldSeatAllowsCreate() {
  await holdAndOptionallyPay(fx.demoUser, [fx.finishSeats[0]]);
  const res = await createOpenBallotForDay();
  expect(res.ok).toBe(true);
}

async function testDemoPaidTicketAllowsCreate() {
  await holdAndOptionallyPay(fx.demoUser, [fx.finishSeats[0]], 'pg-demo-paid-1');
  const res = await createOpenBallotForDay();
  expect(res.ok).toBe(true);
}

async function testRealOrderBlocksCreate() {
  const held = await holdAndOptionallyPay(fx.users[0], [fx.finishSeats[0]]);
  await db.update(orders).set({ status: 'cancelled' }).where(eq(orders.id, held.orderId));
  await db.execute(sql`DELETE FROM seat_claims WHERE order_id = ${held.orderId}`);
  expect(await createOpenBallotForDay()).toEqual({ ok: false, error: 'HAS_EXISTING_ORDERS' });
}

async function testRealTicketBlocksCreate() {
  await holdAndOptionallyPay(fx.users[0], [fx.finishSeats[0]], 'pg-real-paid-1');
  expect(await createOpenBallotForDay()).toEqual({ ok: false, error: 'HAS_EXISTING_ORDERS' });
}

async function testRealWaitlistHeldClaimBlocksCreate() {
  const wlId = await seedRawWaitlistEntry(fx.users[0], false);
  const now = await dbNow(db);
  await db.insert(seatClaims).values({
    raceDayId: fx.raceDayId,
    seatId: fx.finishSeats[0],
    userId: fx.users[0],
    waitlistEntryId: wlId,
    state: 'waitlist_held',
    expiresAt: new Date(now.getTime() + 600_000),
  });
  await db.update(waitlistEntries).set({ status: 'expired', resolvedAt: now }).where(eq(waitlistEntries.id, wlId));
  expect(await createOpenBallotForDay()).toEqual({ ok: false, error: 'HAS_EXISTING_ORDERS' });
}

async function testRealWaitlistEntryBlocksCreate() {
  await seedRawWaitlistEntry(fx.users[0], false);
  expect(await createOpenBallotForDay()).toEqual({ ok: false, error: 'HAS_EXISTING_ORDERS' });
}

async function assertReservedOneDemoSeat(payRef?: string) {
  const demoSeat = fx.finishSeats[0];
  const freeSeat = fx.finishSeats[1];
  await holdAndOptionallyPay(fx.demoUser, [demoSeat], payRef);
  const { lotteryId, drawn, entries } = await setupDrawWithTwoEntrants(fx.finishStandId);
  expect(drawn.winnersCount).toBe(1);
  expect(drawn.losersCount).toBe(1);
  const winner = entries.find((e) => e.status === 'won')!;
  const loser = entries.find((e) => e.status === 'lost')!;
  expect(loser.status).toBe('lost');
  const lostMail = (await db.select().from(outbox)).find((o) => o.dedupeKey === `ballot_lost_mail:${loser.id}`);
  expect((lostMail?.payload as { reason?: string })?.reason).toBe('capacity');
  expect(verifyBallotProof((await getBallotProof(db, lotteryId))!)).toEqual({ valid: true });

  const taken = await holdBallotSeats(db, { userId: winner.userId!, entryId: winner.id, seatIds: [demoSeat], locale: 'en' });
  expect(taken).toMatchObject({ ok: false, error: { code: 'SEATS_TAKEN' } });
  const [demoClaim] = await db.select().from(seatClaims).where(sql`seat_id = ${demoSeat}`);
  expect(demoClaim?.userId).toBe(fx.demoUser);
  expect(demoClaim?.state).toBe(payRef ? 'sold' : 'held');

  const okHold = await holdBallotSeats(db, { userId: winner.userId!, entryId: winner.id, seatIds: [freeSeat], locale: 'en' });
  expect(okHold.ok).toBe(true);
}

async function assertReservedBothDemoSeats(payRef?: string) {
  await holdAndOptionallyPay(fx.demoUser, [fx.finishSeats[0], fx.finishSeats[1]], payRef);
  const { lotteryId, drawn, entries } = await setupDrawWithTwoEntrants(fx.finishStandId);
  expect(drawn.winnersCount).toBe(0);
  expect(drawn.losersCount).toBe(2);
  expect(drawn.status).toBe('completed');
  expect(entries.every((e) => e.status === 'lost')).toBe(true);
  const [lot] = await db.select({ status: lotteries.status }).from(lotteries).where(eq(lotteries.id, lotteryId));
  expect(lot?.status).toBe('completed');
  expect(verifyBallotProof((await getBallotProof(db, lotteryId))!)).toEqual({ valid: true });
}

async function assertGeneralOneDemoSeat(payRef?: string) {
  const held = await holdGeneral(db, {
    userId: fx.demoUser, raceDayId: fx.raceDayId, standId: fx.standingStandId, count: 1, locale: 'en',
  });
  if (!held.ok) throw new Error(`holdGeneral failed: ${JSON.stringify(held.error)}`);
  if (payRef) await payHeldOrder(held.value.orderId, held.value.totalMinor, payRef);
  const demoItems = await db.select().from(orderItems).where(eq(orderItems.orderId, held.value.orderId));
  const demoSeat = demoItems[0]!.seatId;
  const freeSeat = fx.standingSeats.find((id) => id !== demoSeat)!;

  const { lotteryId, drawn, entries } = await setupDrawWithTwoEntrants(fx.standingStandId);
  expect(drawn.winnersCount).toBe(1);
  expect(drawn.losersCount).toBe(1);
  expect(verifyBallotProof((await getBallotProof(db, lotteryId))!)).toEqual({ valid: true });
  const winner = entries.find((e) => e.status === 'won')!;
  const claimed = await holdBallotGeneral(db, {
    userId: winner.userId!, entryId: winner.id, standId: fx.standingStandId, count: 1, locale: 'en',
  });
  expect(claimed.ok).toBe(true);
  if (!claimed.ok) return;
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, claimed.value.orderId));
  expect(items.map((i) => i.seatId)).toEqual([freeSeat]);
  expect(items[0]!.seatId).not.toBe(demoSeat);
}

async function testGeneralSoldOutWhenDemoTakesLastSeat() {
  const created = await createOpenBallotForDay();
  expect(created.ok).toBe(true);
  if (!created.ok) return;
  const e1 = await submitBallotEntry(db, { userId: fx.users[0], lotteryId: created.value.lotteryId, standId: fx.standingStandId, quantity: 1 });
  if (!e1.ok) throw new Error('entry failed');
  await shiftLotteryPastClose(db, created.value.lotteryId);
  const drawn = await drawLottery(db, fx.admin, created.value.lotteryId, { masterSecrets: [TEST_BALLOT_SECRET] });
  expect(drawn.ok).toBe(true);

  const now = await dbNow(db);
  const wlId = await seedRawWaitlistEntry(fx.demoUser, true);
  for (const seatId of fx.standingSeats) {
    await db.insert(seatClaims).values({
      raceDayId: fx.raceDayId,
      seatId,
      userId: fx.demoUser,
      waitlistEntryId: wlId,
      state: 'waitlist_held',
      expiresAt: new Date(now.getTime() + 600_000),
    });
  }
  const claimed = await holdBallotGeneral(db, {
    userId: fx.users[0], entryId: e1.value.entryId, standId: fx.standingStandId, count: 1, locale: 'en',
  });
  expect(claimed).toEqual({ ok: false, error: { code: 'SOLD_OUT' } });
}

/** A companion seat is only sold together with the wheelchair seat beside it, so a lone winner could never take it. */
async function testCompanionSeatsAreNotPromised(demoTakesWheelchairSeat: boolean) {
  await db.update(seats).set({ type: 'wheelchair' }).where(eq(seats.id, fx.finishSeats[0]));
  await db.update(seats).set({ type: 'companion' }).where(eq(seats.id, fx.finishSeats[1]));
  if (demoTakesWheelchairSeat) await holdAndOptionallyPay(fx.demoUser, [fx.finishSeats[0]]);
  const { drawn, entries } = await setupDrawWithTwoEntrants(fx.finishStandId);
  expect(drawn.winnersCount).toBe(demoTakesWheelchairSeat ? 0 : 1);
  for (const winner of entries.filter((e) => e.status === 'won')) {
    const hold = await holdBallotSeats(db, { userId: winner.userId!, entryId: winner.id, seatIds: [fx.finishSeats[0]], locale: 'en' });
    expect(hold.ok).toBe(true);
  }
}

async function testWaitlistHeldSeatReducesCapacity() {
  const { lotteryId } = await (async () => {
    const created = await createOpenBallotForDay();
    if (!created.ok) throw new Error(created.error);
    return created.value;
  })();
  for (const userId of fx.users) {
    expect((await submitBallotEntry(db, { userId, lotteryId, standId: fx.finishStandId, quantity: 1 })).ok).toBe(true);
  }
  const wlId = await seedRawWaitlistEntry(fx.demoUser, true);
  await db.insert(seatClaims).values({
    raceDayId: fx.raceDayId, seatId: fx.finishSeats[0], userId: fx.demoUser, waitlistEntryId: wlId,
    state: 'waitlist_held', expiresAt: new Date((await dbNow(db)).getTime() + 600_000),
  });
  await shiftLotteryPastClose(db, lotteryId);
  const drawn = await drawLottery(db, fx.admin, lotteryId, { masterSecrets: [TEST_BALLOT_SECRET] });
  expect(drawn.ok && drawn.value.winnersCount).toBe(1);
}

async function testDemoOfferedSeatAllowsCreate() {
  const wlId = await seedRawWaitlistEntry(fx.demoUser, true);
  await db.insert(seatClaims).values({
    raceDayId: fx.raceDayId, seatId: fx.finishSeats[0], userId: fx.demoUser, waitlistEntryId: wlId,
    state: 'waitlist_held', expiresAt: new Date((await dbNow(db)).getTime() + 600_000),
  });
  expect((await createOpenBallotForDay()).ok).toBe(true);
}

async function testExpiredDemoHoldDoesNotReduceCapacity() {
  const held = await holdAndOptionallyPay(fx.demoUser, [fx.finishSeats[0]]);
  await db.execute(sql`UPDATE seat_claims SET expires_at = clock_timestamp() - interval '1 minute' WHERE order_id = ${held.orderId}`);
  const { lotteryId, drawn, entries } = await setupDrawWithTwoEntrants(fx.finishStandId);
  expect(drawn.winnersCount).toBe(2);
  expect(drawn.losersCount).toBe(0);
  expect(entries.every((e) => e.status === 'won')).toBe(true);
  expect(verifyBallotProof((await getBallotProof(db, lotteryId))!)).toEqual({ valid: true });
}

describe('ballot create allows demo-only activity and blocks real activity', () => {
  it('allows create when only a cancelled demo order exists', testDemoOnlyActivityAllowsCreate);
  it('allows create when only a demo waitlist entry exists', testDemoWaitlistAllowsCreate);
  it('allows create when only a seat offered to a demo visitor exists', testDemoOfferedSeatAllowsCreate);
  it('allows create when only an active demo held seat exists', testDemoHeldSeatAllowsCreate);
  it('allows create when only a paid demo ticket and sold seat exist', testDemoPaidTicketAllowsCreate);
  it('blocks create with HAS_EXISTING_ORDERS on a real order', testRealOrderBlocksCreate);
  it('blocks create with HAS_EXISTING_ORDERS on a real paid ticket', testRealTicketBlocksCreate);
  it('blocks create with HAS_EXISTING_ORDERS on a real seat_claim', testRealWaitlistHeldClaimBlocksCreate);
  it('blocks create with HAS_EXISTING_ORDERS on a real active waitlist entry', testRealWaitlistEntryBlocksCreate);
});

describe('ballot draw capacity excludes demo-occupied seats', () => {
  it('reserved stand with 1 demo held seat gives capacity 1 and blocks SEATS_TAKEN', () => assertReservedOneDemoSeat());
  it('reserved stand with 1 demo sold seat gives capacity 1 and blocks SEATS_TAKEN', () => assertReservedOneDemoSeat('pg-res-sold-1'));
  it('reserved stand with 2 demo held seats gives capacity 0 and completes', () => assertReservedBothDemoSeats());
  it('reserved stand with 2 demo sold seats gives capacity 0 and completes', () => assertReservedBothDemoSeats('pg-res-sold-2'));
  it('general stand with 1 demo held seat gives capacity 1 and allocates free seat', () => assertGeneralOneDemoSeat());
  it('general stand with 1 demo sold seat gives capacity 1 and allocates free seat', () => assertGeneralOneDemoSeat('pg-gen-sold-1'));
  it('general stand returns SOLD_OUT when all seats are occupied at claim time', testGeneralSoldOutWhenDemoTakesLastSeat);
  it('counts a seat offered from the waiting list as taken', testWaitlistHeldSeatReducesCapacity);
  it('promises no companion seat when its wheelchair seat is free', () => testCompanionSeatsAreNotPromised(false));
  it('promises no companion seat when its wheelchair seat is gone', () => testCompanionSeatsAreNotPromised(true));
  it('ignores expired demo held seat when computing draw capacity', testExpiredDemoHoldDoesNotReduceCapacity);
});
