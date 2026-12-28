import { performance } from 'node:perf_hooks';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import * as schema from '@/db/schema';
import { orderItems, orders, raceDays, raceDayStands, raceSeries, races, stands, users, venues } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { holdSeats } from '@/modules/booking';
import { resetBookingState, seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import type { Viewer } from '@/modules/identity';
import { listAdminRaceDays } from './list';
import { updateStandPrices } from './prices';

let pgDb: PgTestDb;
let db: Db;
let fx: BookingPgFixture;
let admin: Viewer;

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

afterAll(async () => {
  await pgDb.drop();
});

beforeEach(async () => {
  await resetBookingState(db);
  fx = await seedBookingFixture(db, 55);
  await db.update(users).set({ role: 'admin' }).where(eq(users.id, fx.userIds[54]!));
  admin = {
    id: fx.userIds[54]!,
    name: 'Admin',
    email: `${fx.userIds[54]!}@example.com`,
    emailVerified: true,
    role: 'admin',
    locale: 'en',
  };
});

async function assertConsistentOrderPrices(oldOrderId: number) {
  const [oldItem] = await db.select().from(orderItems).where(eq(orderItems.orderId, oldOrderId));
  expect(oldItem?.priceMinor).toBe(30000);

  const allOrders = await db.select().from(orders);
  for (const order of allOrders) {
    const items = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
    const distinctPrices = new Set(items.map((it) => it.priceMinor));
    expect(distinctPrices.size).toBe(1);
    const [p] = [...distinctPrices];
    expect(p === 30000 || p === 42000).toBe(true);
  }
}

async function seed2400RaceDays() {
  const [venue] = await db.select().from(venues).limit(1);
  const [stand] = await db.select().from(stands).where(eq(stands.venueId, venue!.id)).limit(1);
  const [series] = await db
    .insert(raceSeries)
    .values({ slug: 'perf-series', nameEn: 'Perf Series' })
    .returning();
  const dayValues = Array.from({ length: 2400 }, (_, i) => {
    const d = new Date(Date.UTC(2028, 0, 1 + i));
    const ymd = d.toISOString().slice(0, 10);
    return {
      slug: `perf-${i}-${ymd}`,
      venueId: venue!.id,
      onDate: ymd,
      firstRaceAt: new Date(d.getTime() + 3_600_000 * 6),
      status: (i % 4 === 0 ? 'draft' : i % 3 === 0 ? 'closed' : 'on_sale') as
        | 'draft'
        | 'closed'
        | 'on_sale',
      dateStatus: 'confirmed' as const,
    };
  });
  for (let i = 0; i < dayValues.length; i += 400) {
    const inserted = await db
      .insert(raceDays)
      .values(dayValues.slice(i, i + 400))
      .returning({ id: raceDays.id });
    await db.insert(raceDayStands).values(
      inserted.map((d) => ({
        raceDayId: d.id,
        standId: stand!.id,
        venueId: venue!.id,
        priceMinor: 10000,
        currency: venue!.currency,
      })),
    );
    if (i === 0) {
      await db.insert(races).values(
        inserted.slice(0, 50).map((d, idx) => ({
          seriesId: series!.id,
          raceDayId: d.id,
          season: 2100 + idx,
          grade: 'G2' as const,
          obstacle: false,
          distanceM: 2000,
          surface: 'turf' as const,
          sourceGroup: 'jra-graded' as const,
          sourceUrl: 'https://example.com/perf',
        })),
      );
    }
  }
  await db.execute(sql`ANALYZE race_days, race_day_stands, seat_claims`);
}

describe('race-day pricing concurrency and scale on PostgreSQL', () => {
  it('updates stand price during 50 concurrent holds without deadlocks or mixed prices per order', async () => {
    const firstHold = await holdSeats(db, {
      userId: fx.userIds[50]!,
      raceDayId: fx.raceDayId,
      seatIds: [fx.finishSeats[50]!],
      locale: 'en',
    });
    expect(firstHold.ok).toBe(true);
    if (!firstHold.ok) return;

    const conns = await Promise.all(Array.from({ length: 51 }, () => pgDb.pool.connect()));
    try {
      const holdPromises = Array.from({ length: 50 }, (_, i) => {
        const cdb = drizzle(conns[i]!, { schema, casing: 'snake_case' }) as unknown as Db;
        return holdSeats(cdb, {
          userId: fx.userIds[i]!,
          raceDayId: fx.raceDayId,
          seatIds: [fx.finishSeats[i]!],
          locale: 'en',
        });
      });
      const priceDb = drizzle(conns[50]!, { schema, casing: 'snake_case' }) as unknown as Db;
      const [priceRes, ...holdResults] = await Promise.all([
        updateStandPrices(priceDb, admin, {
          raceDayId: fx.raceDayId,
          expectedVersion: 1,
          prices: [{ standId: fx.finishStandId, priceMinor: 42000 }],
        }),
        ...holdPromises,
      ]);
      expect(priceRes.ok).toBe(true);
      expect(holdResults.every((r) => r.ok)).toBe(true);
      await assertConsistentOrderPrices(firstHold.value.orderId);

      const afterHold = await holdSeats(db, {
        userId: fx.userIds[51]!,
        raceDayId: fx.raceDayId,
        seatIds: [fx.finishSeats[51]!],
        locale: 'en',
      });
      expect(afterHold.ok && afterHold.value.totalMinor).toBe(42000);
    } finally {
      for (const c of conns) c.release();
    }
  });

  it('lists a page from 2,400 race days in under 300ms on PostgreSQL', async () => {
    await seed2400RaceDays();
    const start = performance.now();
    const res = await listAdminRaceDays(db, admin, { page: 40 });
    const elapsedMs = performance.now() - start;
    console.log(`listAdminRaceDays(2400 days, page 40): ${elapsedMs.toFixed(2)} ms`);

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.total).toBeGreaterThanOrEqual(2400);
      expect(res.value.items).toHaveLength(25);
    }
    expect(elapsedMs).toBeLessThan(300);
  });
});
