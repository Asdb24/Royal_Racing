import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { orderItems, orders, raceDays, raceDayStands, seatClaims, users } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { getRaceDayAvailability } from './availability';
import { holdGeneral, holdSeats } from './hold';
import {
  claimOwner,
  dbNow,
  resetBookingState,
  seedBookingFixture,
  type BookingPgFixture,
} from './hold-test-fixtures';
import { extendHold, getActiveOrder, releaseOrder } from './order-lifecycle';

let pgDb: PgTestDb;
let db: Db;
let fx: BookingPgFixture;

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

beforeEach(async () => {
  vi.useRealTimers();
  await resetBookingState(db);
  fx = await seedBookingFixture(db, 10);
});

afterAll(async () => {
  vi.useRealTimers();
  await pgDb.drop();
});

describe('holdSeats business rules', () => {
  it('giữ 3 ghế có 1 ghế đã mất: báo đúng ghế đó, 2 ghế kia vẫn trống, đơn cũ còn nguyên', async () => {
    const [u0, u1] = [fx.userIds[0]!, fx.userIds[1]!];
    const [s0, s1, s2, s3] = fx.finishSeats.slice(0, 4) as [number, number, number, number];
    expect((await holdSeats(db, { userId: u0, raceDayId: fx.raceDayId, seatIds: [s0], locale: 'en' })).ok).toBe(true);
    const oldHold = await holdSeats(db, { userId: u1, raceDayId: fx.raceDayId, seatIds: [s3], locale: 'en' });
    expect(oldHold.ok).toBe(true);

    const attempt = await holdSeats(db, { userId: u1, raceDayId: fx.raceDayId, seatIds: [s0, s1, s2], locale: 'en' });
    expect(attempt).toEqual({ ok: false, error: { code: 'SEATS_TAKEN', seatIds: [s0] } });
    expect(await claimOwner(db, fx.raceDayId, s1)).toBeNull();
    expect(await claimOwner(db, fx.raceDayId, s2)).toBeNull();
    expect((await getActiveOrder(db, u1))?.items.map((it) => it.seatId)).toEqual([s3]);
  });

  it('giữ lại đúng ghế mình đang giữ thì thành công và tính lại 10 phút', async () => {
    const uid = fx.userIds[0]!;
    const seat = fx.finishSeats[0]!;
    const first = await holdSeats(db, { userId: uid, raceDayId: fx.raceDayId, seatIds: [seat], locale: 'en' });
    expect(first.ok).toBe(true);
    const shorter = new Date((await dbNow(db)).getTime() + 60_000);
    await db.update(orders).set({ expiresAt: shorter });
    await db.update(seatClaims).set({ expiresAt: shorter });

    const again = await holdSeats(db, { userId: uid, raceDayId: fx.raceDayId, seatIds: [seat], locale: 'en' });
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.value.expiresAt.getTime()).toBeGreaterThan(shorter.getTime() + 8 * 60_000);
  });

  it('5 vé đã mua: giữ 1 được, giữ 2 báo LIMIT_EXCEEDED have 5', async () => {
    const uid = fx.userIds[0]!;
    const [paidOrder] = await db
      .insert(orders)
      .values({ code: 'RR23456789', userId: uid, raceDayId: fx.raceDayId, status: 'paid', currency: 'JPY', totalMinor: 150000, locale: 'en', expiresAt: new Date() })
      .returning();
    await db.insert(seatClaims).values(
      fx.finishSeats.slice(0, 5).map((seatId) => ({ raceDayId: fx.raceDayId, seatId, userId: uid, orderId: paidOrder!.id, state: 'sold' as const, expiresAt: null })),
    );

    expect((await holdSeats(db, { userId: uid, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[5]!, fx.finishSeats[6]!], locale: 'en' }))).toEqual({
      ok: false, error: { code: 'LIMIT_EXCEEDED', limit: 6, have: 5 },
    });
    expect((await holdSeats(db, { userId: uid, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[5]!], locale: 'en' })).ok).toBe(true);
  });

  it('từ chối người chưa xác minh email', async () => {
    const uid = fx.userIds[0]!;
    await db.update(users).set({ emailVerified: false }).where(eq(users.id, uid));
    expect(await holdSeats(db, { userId: uid, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], locale: 'en' })).toEqual({
      ok: false, error: { code: 'EMAIL_NOT_VERIFIED' },
    });
  });
});

describe('holdSeats sales window and validation', () => {
  it('đúng 60 phút trước cuộc đua đầu thì đóng, 60 phút 1 giây thì còn bán', async () => {
    const uid = fx.userIds[0]!;
    const now = await dbNow(db);
    await db.update(raceDays).set({ firstRaceAt: new Date(now.getTime() + 60 * 60_000) }).where(eq(raceDays.id, fx.raceDayId));
    expect(await holdSeats(db, { userId: uid, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], locale: 'en' })).toEqual({
      ok: false, error: { code: 'SALES_CLOSED' },
    });

    const freshNow = await dbNow(db);
    await db.update(raceDays).set({ firstRaceAt: new Date(freshNow.getTime() + 60 * 60_000 + 2500) }).where(eq(raceDays.id, fx.raceDayId));
    expect((await holdSeats(db, { userId: uid, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], locale: 'en' })).ok).toBe(true);
  });

  it.each(['draft', 'closed', 'finished', 'cancelled'] as const)('ngày đua %s không bán', async (status) => {
    await db.update(raceDays).set({ status }).where(eq(raceDays.id, fx.raceDayId));
    expect(await holdSeats(db, { userId: fx.userIds[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], locale: 'en' })).toEqual({
      ok: false, error: { code: 'SALES_CLOSED' },
    });
  });

  it('từ chối mọi lựa chọn ghế không hợp lệ và không ghi gì', async () => {
    const uid = fx.userIds[0]!;
    const s0 = fx.finishSeats[0]!;
    const invalidInputs = [
      [],
      [s0, s0],
      [fx.otherVenueSeatId],
      [-1],
      [2 ** 31],
      fx.finishSeats.slice(0, 7),
    ];
    for (const seatIds of invalidInputs) {
      expect(await holdSeats(db, { userId: uid, raceDayId: fx.raceDayId, seatIds, locale: 'en' })).toEqual({
        ok: false, error: { code: 'INVALID_SELECTION' },
      });
    }
    expect(await db.select().from(orders)).toHaveLength(0);
    expect(await db.select().from(seatClaims)).toHaveLength(0);
  });

  it('từ chối số lượng vé đứng và sai loại khán đài', async () => {
    const uid = fx.userIds[0]!;
    expect(await holdGeneral(db, { userId: uid, raceDayId: fx.raceDayId, standId: fx.standingStandId, count: 0, locale: 'en' })).toEqual({
      ok: false, error: { code: 'INVALID_SELECTION' },
    });
    expect(await holdGeneral(db, { userId: uid, raceDayId: fx.raceDayId, standId: fx.standingStandId, count: 7, locale: 'en' })).toEqual({
      ok: false, error: { code: 'INVALID_SELECTION' },
    });
    expect(await holdSeats(db, { userId: uid, raceDayId: fx.raceDayId, seatIds: [fx.standingSeats[0]!], locale: 'en' })).toEqual({
      ok: false, error: { code: 'INVALID_SELECTION' },
    });
    expect(await holdGeneral(db, { userId: uid, raceDayId: fx.raceDayId, standId: fx.finishStandId, count: 1, locale: 'en' })).toEqual({
      ok: false, error: { code: 'INVALID_SELECTION' },
    });
  });
});

describe('holdSeats replacement and holdGeneral rules', () => {
  it('giữ vé mới thay đơn cũ, nhả ghế cũ và kiểm tra luật trên vé đứng', async () => {
    const uid = fx.userIds[0]!;
    const [s0, s1] = [fx.finishSeats[0]!, fx.finishSeats[1]!];
    const first = await holdSeats(db, { userId: uid, raceDayId: fx.raceDayId, seatIds: [s0], locale: 'en' });
    if (!first.ok) throw new Error('expected ok');
    const second = await holdSeats(db, { userId: uid, raceDayId: fx.raceDayId, seatIds: [s1], locale: 'en' });
    expect(second.ok).toBe(true);
    expect(await claimOwner(db, fx.raceDayId, s0)).toBeNull();
    expect((await db.select().from(orders).where(eq(orders.id, first.value.orderId)))[0]?.status).toBe('cancelled');

    const [paid] = await db
      .insert(orders)
      .values({ code: 'RRJKLMNPQR', userId: uid, raceDayId: fx.raceDayId, status: 'paid', currency: 'JPY', totalMinor: 10000, locale: 'en', expiresAt: new Date() })
      .returning();
    await db.insert(seatClaims).values(
      fx.finishSeats.slice(10, 15).map((seatId) => ({ raceDayId: fx.raceDayId, seatId, userId: uid, orderId: paid!.id, state: 'sold' as const, expiresAt: null })),
    );
    expect(await holdGeneral(db, { userId: uid, raceDayId: fx.raceDayId, standId: fx.standingStandId, count: 2, locale: 'en' })).toEqual({
      ok: false, error: { code: 'LIMIT_EXCEEDED', limit: 6, have: 5 },
    });
    await db.update(raceDays).set({ status: 'closed' }).where(eq(raceDays.id, fx.raceDayId));
    expect(await holdGeneral(db, { userId: uid, raceDayId: fx.raceDayId, standId: fx.standingStandId, count: 1, locale: 'en' })).toEqual({
      ok: false, error: { code: 'SALES_CLOSED' },
    });
  });
});

describe('holdSeats pricing, clock, and ownership', () => {
  it('đổi giá sau khi giữ không đổi tiền của đơn', async () => {
    const held = await holdSeats(db, { userId: fx.userIds[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
    expect(held.ok).toBe(true);
    if (!held.ok) return;
    await db.update(raceDayStands).set({ priceMinor: 99000 }).where(eq(raceDayStands.standId, fx.finishStandId));
    const [item] = await db.select().from(orderItems).where(eq(orderItems.orderId, held.value.orderId));
    const [ord] = await db.select().from(orders).where(eq(orders.id, held.value.orderId));
    expect(item?.priceMinor).toBe(30000);
    expect(ord?.totalMinor).toBe(30000);
  });

  it('hạn giữ lấy theo giờ database dù giờ Node sai', async () => {
    vi.setSystemTime(new Date('2001-01-01T00:00:00Z'));
    const realNow = await dbNow(db);
    const held = await holdSeats(db, { userId: fx.userIds[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
    expect(held.ok).toBe(true);
    if (!held.ok) return;
    expect(held.value.expiresAt.getTime()).toBeGreaterThan(realNow.getTime() + 9 * 60_000);

    await db.update(raceDays).set({ firstRaceAt: new Date(realNow.getTime() + 30 * 60_000) }).where(eq(raceDays.id, fx.raceDayId));
    const avail = await getRaceDayAvailability(db, { slug: 'tokyo-2027-05-30' });
    expect(avail?.salesStatus).toBe('closed');
  });

  it('nhả đơn của chính mình thì trống ghế, getActiveOrder ẩn đơn hết hạn và thay đơn hết hạn ghi expired', async () => {
    const uid = fx.userIds[0]!;
    const [s0, s1] = [fx.finishSeats[0]!, fx.finishSeats[1]!];
    const held = await holdSeats(db, { userId: uid, raceDayId: fx.raceDayId, seatIds: [s0], locale: 'en' });
    if (!held.ok) throw new Error('expected ok');
    expect(await releaseOrder(db, { userId: uid, orderId: held.value.orderId })).toEqual({ ok: true, value: undefined });
    expect(await claimOwner(db, fx.raceDayId, s0)).toBeNull();
    expect((await db.select().from(orders).where(eq(orders.id, held.value.orderId)))[0]?.status).toBe('cancelled');

    const exp = await holdSeats(db, { userId: uid, raceDayId: fx.raceDayId, seatIds: [s0], locale: 'en' });
    if (!exp.ok) throw new Error('expected ok');
    const past = new Date((await dbNow(db)).getTime() - 1000);
    await db.update(orders).set({ expiresAt: past }).where(eq(orders.id, exp.value.orderId));
    await db.update(seatClaims).set({ expiresAt: past }).where(eq(seatClaims.orderId, exp.value.orderId));
    expect(await getActiveOrder(db, uid)).toBeNull();
    expect((await holdSeats(db, { userId: uid, raceDayId: fx.raceDayId, seatIds: [s1], locale: 'en' })).ok).toBe(true);
    expect((await db.select().from(orders).where(eq(orders.id, exp.value.orderId)))[0]?.status).toBe('expired');
  });

  it('không nhả hay gia hạn được đơn của người khác', async () => {
    const held = await holdSeats(db, { userId: fx.userIds[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
    if (!held.ok) throw new Error('expected ok');
    expect(await releaseOrder(db, { userId: fx.userIds[1]!, orderId: held.value.orderId })).toEqual({ ok: false, error: 'NOT_FOUND' });
    expect(await extendHold(db, { userId: fx.userIds[1]!, orderId: held.value.orderId })).toEqual({ ok: false, error: 'NOT_FOUND' });
  });
});

describe('holdSeats extensions, account deletion, and rate limit', () => {

  it('gia hạn cộng 10 phút vào hạn cũ cho đơn và mọi ghế, lần ba bị từ chối, hết hạn không gia hạn được', async () => {
    const uid = fx.userIds[0]!;
    const held = await holdSeats(db, { userId: uid, raceDayId: fx.raceDayId, seatIds: fx.finishSeats.slice(0, 2), locale: 'en' });
    if (!held.ok) throw new Error('expected ok');

    const e1 = await extendHold(db, { userId: uid, orderId: held.value.orderId });
    expect(e1.ok).toBe(true);
    if (!e1.ok) return;
    expect(e1.value.expiresAt.getTime() - held.value.expiresAt.getTime()).toBe(10 * 60_000);
    const claims1 = await db.select().from(seatClaims).where(eq(seatClaims.orderId, held.value.orderId));
    expect(claims1.every((c) => c.expiresAt?.getTime() === e1.value.expiresAt.getTime())).toBe(true);

    expect((await extendHold(db, { userId: uid, orderId: held.value.orderId })).ok).toBe(true);
    expect(await extendHold(db, { userId: uid, orderId: held.value.orderId })).toEqual({ ok: false, error: 'NO_EXTENSIONS_LEFT' });

    const u2 = fx.userIds[1]!;
    const held2 = await holdSeats(db, { userId: u2, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[3]!], locale: 'en' });
    if (!held2.ok) throw new Error('expected ok');
    const past = new Date((await dbNow(db)).getTime() - 1000);
    await db.update(orders).set({ expiresAt: past }).where(eq(orders.id, held2.value.orderId));
    await db.update(seatClaims).set({ expiresAt: past }).where(eq(seatClaims.orderId, held2.value.orderId));
    expect(await extendHold(db, { userId: u2, orderId: held2.value.orderId })).toEqual({ ok: false, error: 'EXPIRED' });
  });

  it('xoá tài khoản đang giữ ghế thì ghế trống ngay và đơn cũ vẫn giữ được với userId null', async () => {
    const uid = fx.userIds[0]!;
    const seat = fx.finishSeats[0]!;
    const held = await holdSeats(db, { userId: uid, raceDayId: fx.raceDayId, seatIds: [seat], locale: 'en' });
    if (!held.ok) throw new Error('expected ok');

    await db.delete(users).where(eq(users.id, uid));
    expect(await claimOwner(db, fx.raceDayId, seat)).toBeNull();
    const [ord] = await db.select().from(orders).where(eq(orders.id, held.value.orderId));
    expect(ord?.status).toBe('cancelled');
    expect(ord?.userId).toBeNull();
  });

  it('tạo quá 20 đơn trong một phút bị TOO_MANY_REQUESTS', async () => {
    const uid = fx.userIds[0]!;
    for (let i = 0; i < 20; i++) {
      const res = await holdSeats(db, { userId: uid, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[i % 5]!], locale: 'en' });
      expect(res.ok).toBe(true);
    }
    const over = await holdSeats(db, { userId: uid, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[6]!], locale: 'en' });
    expect(over).toEqual({ ok: false, error: { code: 'TOO_MANY_REQUESTS' } });
  });
});

describe('holdSeats companion and wheelchair rules', () => {
  it('ghế đi cùng chỉ giữ được khi có ghế xe lăn ngay cạnh trong cùng đơn; ghế xe lăn không đòi giấy tờ', async () => {
    const uid = fx.userIds[0]!;
    const byLabel = (label: string) => fx.finishByLabel.get(label)!;

    // Seed an existing hold to verify a rejected companion hold leaves it untouched.
    const existing = await holdSeats(db, { userId: uid, raceDayId: fx.raceDayId, seatIds: [byLabel('A1')], locale: 'en' });
    expect(existing.ok).toBe(true);

    expect(await holdSeats(db, { userId: uid, raceDayId: fx.raceDayId, seatIds: [byLabel('A2')], locale: 'en' })).toEqual({
      ok: false, error: { code: 'COMPANION_NEEDS_WHEELCHAIR' },
    });
    expect((await getActiveOrder(db, uid))?.items.map((i) => i.seatId)).toEqual([byLabel('A1')]);

    expect(await holdSeats(db, { userId: uid, raceDayId: fx.raceDayId, seatIds: [byLabel('A2'), byLabel('A3')], locale: 'en' })).toEqual({
      ok: false, error: { code: 'COMPANION_NEEDS_WHEELCHAIR' },
    });
    expect(await holdSeats(db, { userId: uid, raceDayId: fx.raceDayId, seatIds: [byLabel('A1'), byLabel('A19')], locale: 'en' })).toEqual({
      ok: false, error: { code: 'COMPANION_NEEDS_WHEELCHAIR' },
    });
    expect((await holdSeats(db, { userId: uid, raceDayId: fx.raceDayId, seatIds: [byLabel('A1'), byLabel('A2')], locale: 'en' })).ok).toBe(true);
    expect((await holdSeats(db, { userId: uid, raceDayId: fx.raceDayId, seatIds: [byLabel('A19'), byLabel('A20')], locale: 'en' })).ok).toBe(true);
    expect((await holdSeats(db, { userId: uid, raceDayId: fx.raceDayId, seatIds: [byLabel('A1'), byLabel('A2'), byLabel('A3')], locale: 'en' })).ok).toBe(true);
  });
});
