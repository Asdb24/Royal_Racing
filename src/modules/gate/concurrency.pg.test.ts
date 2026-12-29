import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import * as schema from '@/db/schema';
import { checkIns, raceDays, refunds, tickets, users } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { dbNow, seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import { cancelRaceDay, refundOrder, settlePayment } from '@/modules/payments';
import { holdAndCreatePayment, makeSucceededEvent, resetPhase4State, seedAdminActor } from '@/modules/payments/settle-test-fixtures';
import { cancelTicket } from '@/modules/tickets';
import { checkIn } from './check-in';

const SECRET = 'gate-pg-concurrency-secret-0123456789';

function pgErrorCode(err: unknown): string | undefined {
  let current: unknown = err;
  const seen = new Set<unknown>();
  while (typeof current === 'object' && current !== null && !seen.has(current)) {
    seen.add(current);
    if ('code' in current && typeof (current as { code?: unknown }).code === 'string') {
      return (current as { code: string }).code;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

let pgDb: PgTestDb;
let db: Db;
let fx: BookingPgFixture;

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

afterAll(async () => {
  await pgDb.drop();
});

beforeEach(async () => {
  await db.execute(sql`TRUNCATE TABLE check_ins RESTART IDENTITY CASCADE`);
  await resetPhase4State(db);
  fx = await seedBookingFixture(db, 30);
  const now = await dbNow(db);
  await db
    .update(raceDays)
    .set({ firstRaceAt: new Date(now.getTime() + 10 * 86_400_000), gateOpen: true })
    .where(eq(raceDays.id, fx.raceDayId));
  await db.update(users).set({ role: 'gate' }).where(eq(users.id, fx.userIds[28]!));
  await db.update(users).set({ role: 'admin' }).where(eq(users.id, fx.userIds[29]!));
});

async function buyTicket(userIndex: number, seatIndex: number, ref: string) {
  const held = await holdAndCreatePayment(db, fx, {
    userIndex,
    seatIds: [fx.finishSeats[seatIndex]!],
    gatewayRef: ref,
  });
  const settled = await settlePayment(
    db,
    makeSucceededEvent({ eventId: `evt_${ref}`, gatewayRef: ref, amountMinor: held.payment.amountMinor }),
  );
  if (settled !== 'PAID') throw new Error(`Expected PAID, got ${settled}`);
  const [ticket] = await db.select().from(tickets).where(eq(tickets.orderId, held.order.orderId));
  return { userId: held.userId, orderId: held.order.orderId, ticket: ticket! };
}

describe('gate check-in concurrency on PostgreSQL', () => {
  it('50 concurrent scans of the same ticket yield strictly 1 ADMITTED and 49 ALREADY_USED', async () => {
    const bought = await buyTicket(0, 0, 'gate_50');
    const conns = await Promise.all(Array.from({ length: 50 }, () => pgDb.pool.connect()));
    try {
      const results = await Promise.all(
        conns.map((conn, i) => {
          const cdb = drizzle(conn, { schema, casing: 'snake_case' }) as unknown as Db;
          return checkIn(cdb, {
            code: bought.ticket.code,
            raceDayId: fx.raceDayId,
            gate: `Gate ${i + 1}`,
            staffId: fx.userIds[28]!,
            ticketSecret: SECRET,
          });
        }),
      );
      expect(results.every((r) => r.ok)).toBe(true);
      expect(results.filter((r) => r.ok && r.value.status === 'ADMITTED')).toHaveLength(1);
      expect(results.filter((r) => r.ok && r.value.status === 'ALREADY_USED')).toHaveLength(49);
    } finally {
      for (const c of conns) c.release();
    }
  });

  it('rejects direct SQL duplicate admitted insert with 23505', async () => {
    const bought = await buyTicket(0, 0, 'gate_sql_dup');
    const res = await checkIn(db, {
      code: bought.ticket.code,
      raceDayId: fx.raceDayId,
      gate: 'Main',
      staffId: fx.userIds[28]!,
      ticketSecret: SECRET,
    });
    expect(res.ok && res.value.status).toBe('ADMITTED');

    let caught: unknown;
    try {
      await db.execute(sql`
        INSERT INTO check_ins (ticket_id, race_day_id, staff_id, gate, result, reason)
        VALUES (${bought.ticket.id}, ${fx.raceDayId}, ${fx.userIds[28]!}, 'Main', 'admitted'::check_in_result, 'OK')
      `);
    } catch (err) {
      caught = err;
    }
    expect(pgErrorCode(caught)).toBe('23505');
  });
});

describe('gate check-in scanId retry on PostgreSQL', () => {
  it('concurrent retry with identical scanId returns ADMITTED for both with 1 row', async () => {
    const bought = await buyTicket(0, 0, 'gate_scan_retry');
    const conns = await Promise.all([pgDb.pool.connect(), pgDb.pool.connect()]);
    try {
      const results = await Promise.all(
        conns.map((conn) => {
          const cdb = drizzle(conn, { schema, casing: 'snake_case' }) as unknown as Db;
          return checkIn(cdb, {
            code: bought.ticket.code,
            raceDayId: fx.raceDayId,
            gate: 'Main',
            staffId: fx.userIds[28]!,
            scanId: 'same-scan-id-001',
            ticketSecret: SECRET,
          });
        }),
      );
      expect(results.every((r) => r.ok && r.value.status === 'ADMITTED')).toBe(true);
      expect(await db.select().from(checkIns)).toHaveLength(1);
    } finally {
      for (const c of conns) c.release();
    }
  });
});

describe('gate check-in lock ordering against cancel and refund', () => {
  it('concurrent checkIn and cancelTicket across 20 tickets have zero deadlocks and never double-grant', async () => {
    const purchases = [];
    for (let i = 0; i < 20; i++) {
      purchases.push(await buyTicket(i, i, `gate_cc_${i}`));
    }
    const conns = await Promise.all(Array.from({ length: 2 }, () => pgDb.pool.connect()));
    try {
      for (const p of purchases) {
        const dbA = drizzle(conns[0]!, { schema, casing: 'snake_case' }) as unknown as Db;
        const dbB = drizzle(conns[1]!, { schema, casing: 'snake_case' }) as unknown as Db;
        const [scanRes, cancelRes] = await Promise.all([
          checkIn(dbA, { code: p.ticket.code, raceDayId: fx.raceDayId, gate: 'Main', staffId: fx.userIds[28]!, ticketSecret: SECRET }),
          cancelTicket(dbB, { userId: p.userId, ticketCode: p.ticket.code, expectedAmountMinor: 30000 }),
        ]);
        const admitted = scanRes.ok && scanRes.value.status === 'ADMITTED';
        const cancelled = cancelRes.ok;
        expect(admitted && cancelled).toBe(false);
        expect(admitted || cancelled).toBe(true);
      }
      const rows = await db.select().from(refunds);
      for (const r of rows) {
        expect(r.reason).toBe('customer');
      }
    } finally {
      for (const c of conns) c.release();
    }
  });

  it('concurrent checkIn, refundOrder, and cancelRaceDay complete without deadlocks', async () => {
    const admin = await seedAdminActor(db);
    const p1 = await buyTicket(0, 0, 'gate_mix_1');
    const p2 = await buyTicket(1, 1, 'gate_mix_2');
    const conns = await Promise.all(Array.from({ length: 3 }, () => pgDb.pool.connect()));
    try {
      const dbA = drizzle(conns[0]!, { schema, casing: 'snake_case' }) as unknown as Db;
      const dbB = drizzle(conns[1]!, { schema, casing: 'snake_case' }) as unknown as Db;
      const dbC = drizzle(conns[2]!, { schema, casing: 'snake_case' }) as unknown as Db;
      await Promise.all([
        checkIn(dbA, { code: p1.ticket.code, raceDayId: fx.raceDayId, gate: 'Main', staffId: fx.userIds[28]!, ticketSecret: SECRET }),
        refundOrder(dbB, admin, { orderId: p2.orderId, note: 'admin refund' }),
        cancelRaceDay(dbC, admin, { raceDayId: fx.raceDayId, note: 'weather' }),
      ]);
      const finalDay = (await db.select().from(raceDays).where(eq(raceDays.id, fx.raceDayId)))[0]!;
      expect(finalDay.status).toBe('cancelled');
    } finally {
      for (const c of conns) c.release();
    }
  });
});
