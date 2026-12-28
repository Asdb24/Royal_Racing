import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { queryRows, type Db } from '@/db/client';
import { orderItems, orders, seatClaims } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { holdGeneral, holdSeats } from './hold';
import {
  dbNow,
  race,
  resetBookingState,
  seedBookingFixture,
  type BookingPgFixture,
} from './hold-test-fixtures';
import { extendHold } from './order-lifecycle';

let pgDb: PgTestDb;
let db: Db;
let fx: BookingPgFixture;

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

beforeEach(async () => {
  await resetBookingState(db);
  fx = await seedBookingFixture(db, 55);
});

afterAll(async () => {
  await pgDb.drop();
});

describe('holdSeats concurrency races', () => {
  it('50 người, một ghế: đúng một người được', async () => {
    const seat = fx.finishSeats[0]!;
    const results = await race(pgDb.pool, 50, (cdb, i) =>
      holdSeats(cdb, { userId: fx.userIds[i]!, raceDayId: fx.raceDayId, seatIds: [seat], locale: 'en' }),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.error.code === 'SEATS_TAKEN')).toHaveLength(49);
  });

  it('ghế vừa hết hạn, 50 người: đúng một người được', async () => {
    const seat = fx.finishSeats[0]!;
    const seedHold = await holdSeats(db, {
      userId: fx.userIds[50]!,
      raceDayId: fx.raceDayId,
      seatIds: [seat],
      locale: 'en',
    });
    expect(seedHold.ok).toBe(true);
    const past = new Date((await dbNow(db)).getTime() - 1000);
    await db.update(orders).set({ expiresAt: past });
    await db.update(seatClaims).set({ expiresAt: past });

    const results = await race(pgDb.pool, 50, (cdb, i) =>
      holdSeats(cdb, { userId: fx.userIds[i]!, raceDayId: fx.raceDayId, seatIds: [seat], locale: 'en' }),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.error.code === 'SEATS_TAKEN')).toHaveLength(49);
  });
});

describe('holdSeats cross-seat swap and single-user storms', () => {
  it('một người bắn 50 yêu cầu khác ghế: còn đúng một đơn pending và ghế của đúng đơn đó', async () => {
    const uid = fx.userIds[0]!;
    const results = await race(pgDb.pool, 50, (cdb, i) =>
      holdSeats(cdb, {
        userId: uid,
        raceDayId: fx.raceDayId,
        seatIds: [fx.finishSeats[i]!],
        locale: 'en',
      }),
    );
    expect(
      results.every((r) => r.ok || r.error.code === 'TOO_MANY_REQUESTS'),
    ).toBe(true);

    const pendingOrders = await db
      .select()
      .from(orders)
      .where(sql`${orders.userId} = ${uid} AND ${orders.status} = 'pending'`);
    expect(pendingOrders).toHaveLength(1);
    const items = await db.select().from(orderItems).where(eq(orderItems.orderId, pendingOrders[0]!.id));
    const claims = await db.select().from(seatClaims).where(eq(seatClaims.userId, uid));
    expect(claims).toHaveLength(items.length);
    expect(claims.every((c) => c.orderId === pendingOrders[0]!.id)).toBe(true);
  });

  it('300 lượt đổi ghế chéo nhau: không lượt nào lỗi 40P01, không ghế nào thuộc đơn đã bỏ', async () => {
    const poolSeats = fx.finishSeats.slice(0, 6);
    const users30 = fx.userIds.slice(0, 30);
    for (let round = 0; round < 6; round++) {
      const results = await race(pgDb.pool, 50, (cdb, i) => {
        const uid = users30[(i + round * 7) % users30.length]!;
        const s1 = poolSeats[(i + round) % poolSeats.length]!;
        const s2 = poolSeats[(i + round + 2) % poolSeats.length]!;
        return holdSeats(cdb, {
          userId: uid,
          raceDayId: fx.raceDayId,
          seatIds: [s1, s2],
          locale: 'en',
        });
      });
      expect(results.every((r) => r.ok || ['SEATS_TAKEN', 'TOO_MANY_REQUESTS'].includes(r.error.code))).toBe(true);
    }

    const orphaned = await queryRows<{ seat_id: number }>(
      db,
      sql`
        SELECT sc.seat_id
        FROM seat_claims sc
        JOIN orders o ON o.id = sc.order_id
        WHERE o.status IN ('cancelled', 'expired')
      `,
    );
    expect(orphaned).toHaveLength(0);
  });
});

async function seedSoldStanding(count: number, code: string) {
  const occupied = fx.standingSeats.slice(0, count);
  const [order] = await db
    .insert(orders)
    .values({
      code,
      userId: fx.userIds[50]!,
      raceDayId: fx.raceDayId,
      status: 'paid',
      currency: 'JPY',
      totalMinor: count * 2000,
      locale: 'en',
      expiresAt: new Date(),
    })
    .returning();
  await db.insert(seatClaims).values(
    occupied.map((seatId) => ({
      raceDayId: fx.raceDayId,
      seatId,
      userId: fx.userIds[50]!,
      orderId: order!.id,
      state: 'sold' as const,
      expiresAt: null,
    })),
  );
}

describe('holdGeneral concurrency', () => {
  it('vé đứng còn 10, 50 người mỗi người 1: đúng 10 người được', async () => {
    await seedSoldStanding(10, 'RR23456789');
    const results = await race(pgDb.pool, 50, (cdb, i) =>
      holdGeneral(cdb, {
        userId: fx.userIds[i]!,
        raceDayId: fx.raceDayId,
        standId: fx.standingStandId,
        count: 1,
        locale: 'en',
      }),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(10);
    expect(
      results.filter((r) => !r.ok && (r.error.code === 'SOLD_OUT' || r.error.code === 'TOO_MANY_REQUESTS')),
    ).toHaveLength(40);
  });

  it('vé đứng còn 5, hai người mỗi người 3 cùng lúc: đúng một người được', async () => {
    await seedSoldStanding(15, 'RRABCDEFGH');
    const results = await race(pgDb.pool, 2, (cdb, i) =>
      holdGeneral(cdb, {
        userId: fx.userIds[i]!,
        raceDayId: fx.raceDayId,
        standId: fx.standingStandId,
        count: 3,
        locale: 'en',
      }),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.error.code === 'SOLD_OUT')).toHaveLength(1);
  });
});

describe('extendHold concurrency', () => {
  it('20 yêu cầu gia hạn cùng lúc chỉ tính 2 lần', async () => {
    const uid = fx.userIds[0]!;
    const held = await holdSeats(db, {
      userId: uid,
      raceDayId: fx.raceDayId,
      seatIds: [fx.finishSeats[0]!],
      locale: 'en',
    });
    expect(held.ok).toBe(true);
    if (!held.ok) return;

    const results = await race(pgDb.pool, 20, (cdb) =>
      extendHold(cdb, { userId: uid, orderId: held.value.orderId }),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(2);
    expect(results.filter((r) => !r.ok && r.error === 'NO_EXTENSIONS_LEFT')).toHaveLength(18);
  });
});
