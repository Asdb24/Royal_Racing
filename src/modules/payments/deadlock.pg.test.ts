import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { queryRows, type Db } from '@/db/client';
import * as schema from '@/db/schema';
import { payments, raceDays, tickets, users } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { holdSeats } from '@/modules/booking';
import { dbNow, seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import { cancelTicket } from '@/modules/tickets';
import { cancelRaceDay } from './refunds';
import { settlePayment } from './settle';
import { makeSucceededEvent, resetPhase4State, seedAdminActor } from './settle-test-fixtures';

let pgDb: PgTestDb;
let db: Db;
let fx: BookingPgFixture;

beforeAll(async () => { pgDb = await createPgTestDb(); db = pgDb.db; });
beforeEach(async () => {
  await resetPhase4State(db);
  fx = await seedBookingFixture(db, 30);
  const now = await dbNow(db);
  await db.update(raceDays).set({ firstRaceAt: new Date(now.getTime() + 10 * 86_400_000) }).where(eq(raceDays.id, fx.raceDayId));
});
afterAll(async () => { await pgDb.drop(); });

function isDeadlockError(err: unknown): boolean {
  let cur: unknown = err;
  while (cur && typeof cur === 'object') {
    if ((cur as { code?: string }).code === '40P01') return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

async function seedDeadlockTargets(seatsPool: number[]) {
  const openRefs: Array<{ ref: string; amount: number }> = [];
  const ticketTargets: Array<{ userId: string; code: string; amount: number }> = [];
  for (let i = 0; i < 6; i++) {
    const h = await holdSeats(db, { userId: fx.userIds[i]!, raceDayId: fx.raceDayId, seatIds: [seatsPool[i]!], locale: 'en' });
    if (!h.ok) throw new Error('seed hold failed');
    const [p] = await db.insert(payments).values({
      orderId: h.value.orderId, gateway: 'simulator', gatewayRef: `dl_p_${i}`,
      amountMinor: h.value.totalMinor, currency: h.value.currency, status: 'open',
    }).returning();
    if (i < 3) {
      await settlePayment(db, makeSucceededEvent({ eventId: `dl_s_${i}`, gatewayRef: p!.gatewayRef, amountMinor: h.value.totalMinor }));
      const [t] = await db.select().from(tickets).where(eq(tickets.orderId, h.value.orderId));
      ticketTargets.push({ userId: fx.userIds[i]!, code: t!.code, amount: h.value.totalMinor });
    } else openRefs.push({ ref: p!.gatewayRef, amount: h.value.totalMinor });
  }
  return { openRefs, ticketTargets };
}

describe('canonical lock order deadlock freedom', () => {
  it('concurrent settlePayment, holdSeats, cancelTicket, user delete, and cancelRaceDay produce zero 40P01 errors', async () => {
    const seatsPool = fx.finishSeats.slice(0, 12);
    const deadlocks: unknown[] = [];
    const withConn = async (fn: (cdb: Db) => Promise<void>) => {
      const client = await pgDb.pool.connect();
      const cdb = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
      try { await fn(cdb); } catch (err) { if (isDeadlockError(err)) deadlocks.push(err); else throw err; } finally { client.release(); }
    };
    const admin = await seedAdminActor(db);
    const { openRefs, ticketTargets } = await seedDeadlockTargets(seatsPool);
    await Promise.all([
      ...openRefs.map((o, i) => withConn(async (cdb) => { await settlePayment(cdb, makeSucceededEvent({ eventId: `dl_go_${i}`, gatewayRef: o.ref, amountMinor: o.amount })); })),
      ...ticketTargets.map((t) => withConn(async (cdb) => { await cancelTicket(cdb, { userId: t.userId, ticketCode: t.code, expectedAmountMinor: t.amount }); })),
      ...Array.from({ length: 12 }, (_, i) => withConn(async (cdb) => {
        await holdSeats(cdb, { userId: fx.userIds[(i + 6) % 20]!, raceDayId: fx.raceDayId, seatIds: [seatsPool[i % seatsPool.length]!, seatsPool[(i + 3) % seatsPool.length]!], locale: 'en' });
      })),
      withConn(async (cdb) => { await cdb.delete(users).where(eq(users.id, fx.userIds[3]!)); }),
      withConn(async (cdb) => { await cdb.delete(users).where(eq(users.id, fx.userIds[4]!)); }),
      withConn(async (cdb) => { await cancelRaceDay(cdb, admin, { raceDayId: fx.raceDayId, note: 'deadlock drill' }); }),
    ]);
    expect(deadlocks).toHaveLength(0);
    const dup = Number((await queryRows<{ c: number }>(db, sql`SELECT count(*)::int AS c FROM (SELECT race_day_id, seat_id FROM tickets WHERE status <> 'cancelled' GROUP BY race_day_id, seat_id HAVING count(*) > 1) x`))[0]!.c);
    expect(dup).toBe(0);
  }, 60_000);
});
