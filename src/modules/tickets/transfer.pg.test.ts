import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { getPgErrorCode } from '@/db/error';
import * as schema from '@/db/schema';
import { raceDays, seatClaims, ticketTransfers, tickets, users } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import { checkIn } from '@/modules/gate';
import { settlePayment } from '@/modules/payments';
import { holdAndCreatePayment, makeSucceededEvent, resetPhase4State } from '@/modules/payments/settle-test-fixtures';
import { acceptTransfer } from './transfer-accept';
import { createTransfer } from './transfer-create';
import { recallTransfer } from './transfer-resolve';
import { hashTransferToken } from './transfer-types';

const TICKET_SECRET = 'pg-transfer-secret-0123456789abcdefghijk';

let pgDb: PgTestDb;
let db: Db;
let fx: BookingPgFixture;

function connDb(): Db {
  return drizzle(pgDb.pool, { schema, casing: 'snake_case' }) as unknown as Db;
}

async function buyTicket(userIndex: number, seatId: number, ref: string) {
  const { order, payment } = await holdAndCreatePayment(db, fx, {
    userIndex, seatIds: [seatId], gatewayRef: ref, locale: 'en',
  });
  await settlePayment(db, makeSucceededEvent({
    eventId: `pg_tr_${ref}`, gatewayRef: payment.gatewayRef, amountMinor: order.totalMinor,
  }));
  const [ticket] = await db.select().from(tickets).where(eq(tickets.orderId, order.orderId));
  return { order, ticket: ticket!, userId: fx.userIds[userIndex]! };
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
  await db.update(raceDays).set({
    firstRaceAt: new Date(Date.now() + 10 * 86_400_000),
    gateOpen: true,
  }).where(eq(raceDays.id, fx.raceDayId));
  await db.insert(users).values({
    id: 'pg-gate-staff', name: 'PG Gate', email: 'pg-gate@example.com',
    emailVerified: true, role: 'gate', locale: 'en',
  });
});

afterAll(async () => {
  await pgDb.drop();
});

describe('P7A PostgreSQL transfer contention (2+ connections)', () => {
  it('allows only one concurrent createTransfer for the same ticket', async () => {
    const { ticket, userId } = await buyTicket(0, fx.finishSeats[0]!, 'dup');
    const [rec] = await db.select().from(users).where(eq(users.id, fx.userIds[1]!));
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        createTransfer(connDb(), { actorId: userId, ticketCode: ticket.code, toEmail: rec!.email, ticketSecret: TICKET_SECRET }),
      ),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.error === 'TRANSFER_PENDING')).toHaveLength(4);
    expect(await db.select().from(ticketTransfers)).toHaveLength(1);
  });

  it('races acceptTransfer against recallTransfer cleanly', async () => {
    const { order, ticket, userId: senderId } = await buyTicket(0, fx.finishSeats[1]!, 'acc_rec');
    const [rec] = await db.select().from(users).where(eq(users.id, fx.userIds[1]!));
    const token = 'B'.repeat(43);
    const transferId = await createWithKnownToken(senderId, ticket.code, rec!.email, token);
    const [acceptRes, recallRes] = await Promise.all([
      acceptTransfer(connDb(), { actorId: rec!.id, token }),
      recallTransfer(connDb(), { actorId: senderId, transferId }),
    ]);
    expect(Number(acceptRes.ok) + Number(recallRes.ok)).toBe(1);
    const [tAfter] = await db.select().from(tickets).where(eq(tickets.id, ticket.id));
    const [cAfter] = await db.select().from(seatClaims).where(eq(seatClaims.orderId, order.orderId));
    expect(tAfter?.holderId).toBe(acceptRes.ok ? rec!.id : senderId);
    expect(cAfter?.userId).toBe(acceptRes.ok ? rec!.id : senderId);
  });

  it('allows acceptTransfer only once when submitted simultaneously twice', async () => {
    const { ticket, userId: senderId } = await buyTicket(0, fx.finishSeats[2]!, 'acc_twice');
    const [rec] = await db.select().from(users).where(eq(users.id, fx.userIds[1]!));
    const token = 'C'.repeat(43);
    await createWithKnownToken(senderId, ticket.code, rec!.email, token);
    const [r1, r2] = await Promise.all([
      acceptTransfer(connDb(), { actorId: rec!.id, token }),
      acceptTransfer(connDb(), { actorId: rec!.id, token }),
    ]);
    expect(Number(r1.ok) + Number(r2.ok)).toBe(1);
    expect([r1, r2].find((r) => !r.ok)).toEqual({ ok: false, error: 'TRANSFER_NOT_PENDING' });
  });

  it('races acceptTransfer against checkIn without double-entry or deadlock', async () => {
    const { ticket, userId: senderId } = await buyTicket(0, fx.finishSeats[3]!, 'acc_gate');
    const [rec] = await db.select().from(users).where(eq(users.id, fx.userIds[1]!));
    const token = 'D'.repeat(43);
    await createWithKnownToken(senderId, ticket.code, rec!.email, token);
    await db.execute(sql`UPDATE ticket_transfers SET created_at = clock_timestamp() - interval '2 hours', expires_at = clock_timestamp() + interval '5 seconds' WHERE ticket_id = ${ticket.id}`);
    const [accRes, gateRes] = await Promise.allSettled([
      acceptTransfer(connDb(), { actorId: rec!.id, token }),
      checkIn(connDb(), { code: ticket.code, raceDayId: fx.raceDayId, gate: 'Main', staffId: 'pg-gate-staff', ticketSecret: TICKET_SECRET }),
    ]);
    for (const r of [accRes, gateRes]) {
      if (r.status === 'rejected') expect(getPgErrorCode(r.reason)).not.toBe('40P01');
    }
    const admitted = gateRes.status === 'fulfilled' && gateRes.value.ok && gateRes.value.value.status === 'ADMITTED';
    const accepted = accRes.status === 'fulfilled' && accRes.value.ok;
    expect(admitted && accepted).toBe(false);
  });
});
