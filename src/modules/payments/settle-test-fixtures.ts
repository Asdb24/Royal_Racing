import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { payments, users } from '@/db/schema';
import { holdSeats } from '@/modules/booking';
import { dbNow, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import type { Viewer } from '@/modules/identity';
import type { Currency, Gateway, PaymentEvent } from './events';

export async function seedAdminActor(db: Db, id = 'test-admin'): Promise<Viewer> {
  const email = `${id}@example.com`;
  await db
    .insert(users)
    .values({ id, name: `Admin ${id}`, email, emailVerified: true, role: 'admin', locale: 'en' })
    .onConflictDoNothing({ target: users.id });
  return { id, name: `Admin ${id}`, email, emailVerified: true, role: 'admin', locale: 'en' };
}

export async function resetPhase4State(db: Db): Promise<void> {
  await db.execute(sql`
    TRUNCATE TABLE
      invoices, invoice_counters, outbox, order_add_ons, race_day_add_ons, add_ons,
      ticket_transfers, tickets, refunds, payment_events, payments, seat_claims, order_items, orders,
      race_day_stands, races, race_days, race_series, seats, stands, venues,
      sessions, accounts, verifications, users
    RESTART IDENTITY CASCADE
  `);
}

export async function holdAndCreatePayment(
  db: Db,
  fx: BookingPgFixture,
  input: {
    userIndex?: number;
    seatIds: number[];
    gateway?: Gateway;
    gatewayRef: string;
    locale?: 'en' | 'ja' | 'vi';
  },
) {
  const userId = fx.userIds[input.userIndex ?? 0]!;
  const held = await holdSeats(db, {
    userId,
    raceDayId: fx.raceDayId,
    seatIds: input.seatIds,
    locale: input.locale ?? 'en',
  });
  if (!held.ok) throw new Error(`Expected hold to succeed, got ${held.error.code}`);

  const [payment] = await db
    .insert(payments)
    .values({
      orderId: held.value.orderId,
      gateway: input.gateway ?? 'simulator',
      gatewayRef: input.gatewayRef,
      amountMinor: held.value.totalMinor,
      currency: held.value.currency,
      status: 'open',
    })
    .returning();
  return { order: held.value, payment: payment!, userId };
}

export async function expireOrderInDb(db: Db, orderId: number): Promise<void> {
  const past = new Date((await dbNow(db)).getTime() - 60_000);
  await db.execute(
    sql`UPDATE orders SET status = 'expired', expires_at = ${past.toISOString()}::timestamptz WHERE id = ${orderId}`,
  );
  await db.execute(sql`DELETE FROM seat_claims WHERE order_id = ${orderId} AND state = 'held'`);
}

export function makeSucceededEvent(input: {
  gateway?: Gateway;
  eventId: string;
  gatewayRef: string;
  amountMinor: number;
  currency?: Currency;
  chargeRef?: string;
  cardBrand?: string;
  cardLast4?: string;
  paidAt?: Date;
}): PaymentEvent {
  return {
    gateway: input.gateway ?? 'simulator',
    eventId: input.eventId,
    gatewayRef: input.gatewayRef,
    type: 'succeeded',
    amountMinor: input.amountMinor,
    currency: input.currency ?? 'JPY',
    chargeRef: input.chargeRef ?? `ch_${input.eventId}`,
    paidAt: input.paidAt ?? new Date('2026-12-28T10:00:00.000Z'),
    cardBrand: input.cardBrand ?? 'Visa',
    cardLast4: input.cardLast4 ?? '4242',
  };
}

export async function countRows(db: Db, table: string): Promise<number> {
  const rows = await queryRows<{ c: number }>(db, sql.raw(`SELECT count(*)::int AS c FROM "${table}"`));
  return Number(rows[0]!.c);
}
