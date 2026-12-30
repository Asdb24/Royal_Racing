import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { getPgErrorCode } from '@/db/error';
import * as schema from '@/db/schema';
import { orders, outbox, raceDays, seatClaims, ticketTransfers, tickets, users } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { adminRefundOrder } from '@/modules/admin';
import { holdSeats } from '@/modules/booking';
import { seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import type { Viewer } from '@/modules/identity';
import { cancelRaceDay, settlePayment } from '@/modules/payments';
import { holdAndCreatePayment, makeSucceededEvent, resetPhase4State, seedAdminActor } from '@/modules/payments/settle-test-fixtures';
import { acceptTransfer } from './transfer-accept';
import { createTransfer } from './transfer-create';
import { returnTransferredTicket } from './transfer-return';
import { hashTransferToken } from './transfer-types';

const TICKET_SECRET = 'pg-conc-transfer-secret-0123456789abcdef';

let pgDb: PgTestDb;
let db: Db;
let fx: BookingPgFixture;
let admin: Viewer;

function connDb(): Db {
  return drizzle(pgDb.pool, { schema, casing: 'snake_case' }) as unknown as Db;
}

async function buySeats(userIndex: number, seatIds: number[], ref: string) {
  const { order, payment } = await holdAndCreatePayment(db, fx, {
    userIndex, seatIds, gatewayRef: ref, locale: 'en',
  });
  await settlePayment(db, makeSucceededEvent({
    eventId: `pg_c_${ref}`, gatewayRef: payment.gatewayRef, amountMinor: order.totalMinor,
  }));
  const rows = await db.select().from(tickets).where(eq(tickets.orderId, order.orderId));
  return { order, tickets: rows, userId: fx.userIds[userIndex]! };
}

async function createWithKnownToken(actorId: string, ticketCode: string, toEmail: string, rawToken: string) {
  const res = await createTransfer(db, { actorId, ticketCode, toEmail, ticketSecret: TICKET_SECRET });
  if (!res.ok) throw new Error(`createTransfer failed: ${res.error}`);
  await db.update(ticketTransfers).set({ tokenHash: hashTransferToken(rawToken)! }).where(eq(ticketTransfers.id, res.value.transferId));
  return res.value.transferId;
}

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

beforeEach(async () => {
  await resetPhase4State(db);
  fx = await seedBookingFixture(db, 10);
  admin = await seedAdminActor(db, 'pg-admin-conc');
  await db.update(raceDays).set({
    firstRaceAt: new Date(Date.now() + 10 * 86_400_000),
    gateOpen: true,
  }).where(eq(raceDays.id, fx.raceDayId));
});

afterAll(async () => {
  await pgDb.drop();
});

describe('P7A PostgreSQL concurrency: refunds and ticket limits', () => {
  it('enforces tickets_per_day limit when receiver accepts 2 tickets simultaneously at cap - 1', async () => {
    const [rec] = await db.select().from(users).where(eq(users.id, fx.userIds[3]!));
    await buySeats(3, fx.finishSeats.slice(0, 5), 'cap_init');
    const fromA = await buySeats(0, [fx.finishSeats[5]!], 'cap_a');
    const fromB = await buySeats(1, [fx.finishSeats[6]!], 'cap_b');
    const tokA = 'E'.repeat(43);
    const tokB = 'F'.repeat(43);
    await createWithKnownToken(fromA.userId, fromA.tickets[0]!.code, rec!.email, tokA);
    await createWithKnownToken(fromB.userId, fromB.tickets[0]!.code, rec!.email, tokB);
    const [rA, rB] = await Promise.all([
      acceptTransfer(connDb(), { actorId: rec!.id, token: tokA }),
      acceptTransfer(connDb(), { actorId: rec!.id, token: tokB }),
    ]);
    expect(Number(rA.ok) + Number(rB.ok)).toBe(1);
    expect([rA, rB].find((r) => !r.ok)).toEqual({ ok: false, error: 'RECIPIENT_LIMIT_EXCEEDED' });
    expect(await db.select().from(seatClaims).where(eq(seatClaims.userId, rec!.id))).toHaveLength(6);
  });

  it('races acceptTransfer against adminRefundOrder with zero 40P01 deadlocks', async () => {
    const fromA = await buySeats(0, [fx.finishSeats[0]!], 'ref_race');
    const [rec] = await db.select().from(users).where(eq(users.id, fx.userIds[1]!));
    const token = 'G'.repeat(43);
    await createWithKnownToken(fromA.userId, fromA.tickets[0]!.code, rec!.email, token);
    const [accRes, refRes] = await Promise.allSettled([
      acceptTransfer(connDb(), { actorId: rec!.id, token }),
      adminRefundOrder(connDb(), admin, { orderId: fromA.order.orderId, expectedAmountMinor: fromA.order.totalMinor, note: 'race' }),
    ]);
    for (const r of [accRes, refRes]) {
      if (r.status === 'rejected') expect(getPgErrorCode(r.reason)).not.toBe('40P01');
    }
    expect((await db.select().from(tickets).where(eq(tickets.id, fromA.tickets[0]!.id)))[0]?.status).toBe('cancelled');
    expect(await db.select().from(seatClaims).where(eq(seatClaims.orderId, fromA.order.orderId))).toHaveLength(0);
  });
});

async function holdPendingSeat(userIndex: number, seatId: number): Promise<number> {
  const held = await holdSeats(db, {
    userId: fx.userIds[userIndex]!,
    raceDayId: fx.raceDayId,
    seatIds: [seatId],
    locale: 'en',
  });
  if (!held.ok) throw new Error(`holdSeats failed: ${held.error.code}`);
  return held.value.orderId;
}

function assertNotDeadlock(r: PromiseSettledResult<unknown>): void {
  if (r.status === 'rejected') {
    expect(getPgErrorCode(r.reason)).not.toBe('40P01');
  }
}

describe('P7A PostgreSQL concurrency: sender deletion', () => {
  it('races deleting sender (with pending order on same race day) against acceptTransfer without 40P01 deadlock', async () => {
    const s1 = await buySeats(0, [fx.finishSeats[0]!], 'del_s1');
    const pendingOrderId = await holdPendingSeat(0, fx.finishSeats[1]!);
    const [r1] = await db.select().from(users).where(eq(users.id, fx.userIds[1]!));
    const tok1 = 'H'.repeat(43);
    const transferId = await createWithKnownToken(s1.userId, s1.tickets[0]!.code, r1!.email, tok1);

    const [d1, a1] = await Promise.allSettled([
      connDb().delete(users).where(eq(users.id, s1.userId)),
      acceptTransfer(connDb(), { actorId: r1!.id, token: tok1 }),
    ]);
    assertNotDeadlock(d1);
    assertNotDeadlock(a1);
    expect(d1.status).toBe('fulfilled');

    const [pendingAfter] = await db.select().from(orders).where(eq(orders.id, pendingOrderId));
    expect(['cancelled', 'expired']).toContain(pendingAfter?.status);
    expect(pendingAfter?.userId).toBeNull();
    expect(await db.select().from(seatClaims).where(eq(seatClaims.orderId, pendingOrderId))).toHaveLength(0);

    const [ttAfter] = await db.select().from(ticketTransfers).where(eq(ticketTransfers.id, transferId));
    expect(ttAfter?.fromUserId).toBeNull();
    if (a1.status === 'fulfilled' && a1.value.ok) {
      const [tAfter] = await db.select().from(tickets).where(eq(tickets.id, s1.tickets[0]!.id));
      const [cAfter] = await db.select().from(seatClaims).where(eq(seatClaims.orderId, s1.order.orderId));
      expect(tAfter?.holderId).toBe(r1!.id);
      expect(cAfter?.userId).toBe(r1!.id);
    } else {
      expect(ttAfter?.status).toBe('cancelled_by_system');
      expect(ttAfter?.resolvedAt).not.toBeNull();
      const [ob] = await db.select().from(outbox).where(sql`dedupe_key = ${`transfer_invite_mail:${transferId}`}`);
      expect((ob?.payload as Record<string, unknown> | undefined)?.sealedToken).toBeUndefined();
    }
  });
});

describe('P7A PostgreSQL concurrency: recipient deletion', () => {
  it('races deleting recipient (with pending order on same race day) against acceptTransfer and returnTransferredTicket without 40P01 deadlock', async () => {
    const s2 = await buySeats(2, [fx.finishSeats[2]!], 'del_rec_acc');
    const [r2] = await db.select().from(users).where(eq(users.id, fx.userIds[3]!));
    const recPendingOrderId = await holdPendingSeat(3, fx.finishSeats[3]!);
    const tokRec = 'K'.repeat(43);
    const recTransferId = await createWithKnownToken(s2.userId, s2.tickets[0]!.code, r2!.email, tokRec);

    const [dRec, aRec] = await Promise.allSettled([
      connDb().delete(users).where(eq(users.id, r2!.id)),
      acceptTransfer(connDb(), { actorId: r2!.id, token: tokRec }),
    ]);
    assertNotDeadlock(dRec);
    assertNotDeadlock(aRec);
    expect(dRec.status).toBe('fulfilled');

    const [recPendingAfter] = await db.select().from(orders).where(eq(orders.id, recPendingOrderId));
    expect(['cancelled', 'expired']).toContain(recPendingAfter?.status);
    expect(recPendingAfter?.userId).toBeNull();
    expect(await db.select().from(seatClaims).where(eq(seatClaims.orderId, recPendingOrderId))).toHaveLength(0);
    if (aRec.status === 'fulfilled' && aRec.value.ok) {
      const [ttRec] = await db.select().from(ticketTransfers).where(eq(ticketTransfers.id, recTransferId));
      expect(ttRec).toMatchObject({ status: 'cancelled_by_system', toUserId: null });
      expect(ttRec?.resolvedAt).not.toBeNull();
      const [tRec] = await db.select().from(tickets).where(eq(tickets.id, s2.tickets[0]!.id));
      expect(tRec?.holderId).toBeNull();
    }

    const s3 = await buySeats(4, [fx.finishSeats[4]!], 'del_r3');
    const [r3] = await db.select().from(users).where(eq(users.id, fx.userIds[5]!));
    const tok3 = 'J'.repeat(43);
    await createWithKnownToken(s3.userId, s3.tickets[0]!.code, r3!.email, tok3);
    const accepted = await acceptTransfer(db, { actorId: r3!.id, token: tok3 });
    if (!accepted.ok) throw new Error('accept failed');
    const [d3, ret3] = await Promise.allSettled([
      connDb().delete(users).where(eq(users.id, r3!.id)),
      returnTransferredTicket(connDb(), { actorId: r3!.id, ticketCode: accepted.value.ticketCode }),
    ]);
    assertNotDeadlock(d3);
    assertNotDeadlock(ret3);
    expect((await cancelRaceDay(db, admin, { raceDayId: fx.raceDayId, note: 'rain' })).ok).toBe(true);
    expect(await db.select().from(seatClaims)).toHaveLength(0);
  });
});
