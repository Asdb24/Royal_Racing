import crypto from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Db } from '@/db/client';
import * as schema from '@/db/schema';
import {
  orders,
  payments,
  raceDays,
  raceDayStands,
  seats,
  stands,
  tickets,
  users,
  venues,
} from '@/db/schema';
import type { PgTestDb } from '@/db/testing-pg';
import { holdSeats } from '@/modules/booking';
import { settlePayment } from '@/modules/payments';

export function isDeadlockError(err: unknown): boolean {
  let cur: unknown = err;
  while (cur && typeof cur === 'object') {
    if ((cur as { code?: string }).code === '40P01') return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

export async function withConn<T>(
  pgDb: PgTestDb,
  fn: (cdb: Db) => Promise<T>,
): Promise<T> {
  const client = await pgDb.pool.connect();
  const cdb = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Db;
  try {
    return await fn(cdb);
  } finally {
    client.release();
  }
}

export async function truncateResetWorld(db: Db): Promise<void> {
  // Audit rows and invoices refuse every removal, so their guards are off while the test database is emptied.
  await db.transaction(async (tx) => {
    await tx.execute(sql`ALTER TABLE audit_logs DISABLE TRIGGER USER`);
    await tx.execute(sql`ALTER TABLE invoices DISABLE TRIGGER USER`);
    await tx.execute(sql`
      TRUNCATE TABLE
        check_ins, invoices, invoice_counters, outbox, refunds, payment_events, payments,
        tickets, order_add_ons, race_day_add_ons, add_ons, seat_claims, order_items, orders,
        race_day_stands, races, race_days, race_series, seats, stands, venues,
        import_previews, imports, audit_logs, settings, sessions, accounts, verifications, users
      RESTART IDENTITY CASCADE
    `);
    await tx.execute(sql`ALTER TABLE invoices ENABLE TRIGGER USER`);
    await tx.execute(sql`ALTER TABLE audit_logs ENABLE TRIGGER USER`);
  });
}

export async function seedConcurrencyWorld(db: Db) {
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo', nameEn: 'Tokyo', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
    lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left', disciplines: ['gallop'],
    organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [reservedStand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 40, covered: true, trackView: 'finish',
  }).returning();
  const [generalStand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'standing', kind: 'general', capacity: 20, covered: false, trackView: 'main',
  }).returning();
  const reservedSeats = await db.insert(seats).values(
    Array.from({ length: 20 }, (_, i) => ({
      standId: reservedStand!.id, block: 1, row: 'A', number: i + 1, type: 'standard' as const,
    })),
  ).returning();
  await db.insert(seats).values(
    Array.from({ length: 10 }, (_, i) => ({
      standId: generalStand!.id, block: 1, row: 'G', number: i + 1, type: 'standard' as const,
    })),
  );
  const future = new Date(Date.now() + 14 * 86_400_000);
  const [day] = await db.insert(raceDays).values({
    slug: 'tokyo-2027-05-30', venueId: venue!.id, onDate: '2027-05-30',
    firstRaceAt: future, status: 'on_sale', gateOpen: true, dateStatus: 'confirmed',
  }).returning();
  const [cleanDay] = await db.insert(raceDays).values({
    slug: 'tokyo-2027-06-06', venueId: venue!.id, onDate: '2027-06-06',
    firstRaceAt: new Date(Date.now() + 21 * 86_400_000), status: 'closed', gateOpen: true, dateStatus: 'confirmed',
  }).returning();
  await db.insert(raceDayStands).values([
    { raceDayId: day!.id, standId: reservedStand!.id, venueId: venue!.id, priceMinor: 30000, currency: 'JPY' },
    { raceDayId: day!.id, standId: generalStand!.id, venueId: venue!.id, priceMinor: 10000, currency: 'JPY' },
    { raceDayId: cleanDay!.id, standId: reservedStand!.id, venueId: venue!.id, priceMinor: 99999, currency: 'JPY' },
  ]);

  const futureExp = new Date(Date.now() + 86_400_000);
  const pastExp = new Date(Date.now() - 86_400_000);
  await db.insert(users).values([
    { id: 'real-1', name: 'Real 1', email: 'r1@example.com', emailVerified: true, role: 'customer', isDemo: false },
    { id: 'real-2', name: 'Real 2', email: 'r2@example.com', emailVerified: true, role: 'customer', isDemo: false },
    { id: 'real-gate', name: 'Real Gate', email: 'rg@example.com', emailVerified: true, role: 'gate', isDemo: false },
    { id: 'demo-live-1', name: 'Demo Live 1', email: 'dl1@demo.invalid', emailVerified: true, role: 'customer', isDemo: true, demoKind: 'customer', demoExpiresAt: futureExp },
    { id: 'demo-live-2', name: 'Demo Live 2', email: 'dl2@demo.invalid', emailVerified: true, role: 'customer', isDemo: true, demoKind: 'customer', demoExpiresAt: futureExp },
    { id: 'demo-exp', name: 'Demo Exp', email: 'de@demo.invalid', emailVerified: true, role: 'customer', isDemo: true, demoKind: 'customer', demoExpiresAt: pastExp },
    { id: 'demo-gate', name: 'Demo Gate', email: 'dg@demo.invalid', emailVerified: true, role: 'gate', isDemo: true, demoKind: 'gate', demoExpiresAt: futureExp },
  ]);

  return {
    venue: venue!,
    day: day!,
    cleanDay: cleanDay!,
    reservedStand: reservedStand!,
    generalStand: generalStand!,
    reservedSeats: reservedSeats.map((s) => s.id),
  };
}

export async function seedPaidTicket(
  db: Db,
  input: { userId: string; raceDayId: number; seatId: number; ref: string },
) {
  const h = await holdSeats(db, {
    userId: input.userId,
    raceDayId: input.raceDayId,
    seatIds: [input.seatId],
    locale: 'en',
  });
  if (!h.ok) throw new Error(`seedPaidTicket hold failed: ${JSON.stringify(h.error)}`);
  await db.insert(payments).values({
    orderId: h.value.orderId,
    gateway: 'simulator',
    gatewayRef: input.ref,
    amountMinor: h.value.totalMinor,
    currency: h.value.currency,
    status: 'open',
  });
  const outcome = await settlePayment(db, {
    gateway: 'simulator',
    eventId: `evt-${input.ref}-${crypto.randomBytes(2).toString('hex')}`,
    gatewayRef: input.ref,
    type: 'succeeded',
    amountMinor: h.value.totalMinor,
    currency: h.value.currency,
    chargeRef: `ch-${input.ref}`,
    paidAt: new Date('2027-05-01T12:00:00.000Z'),
  });
  if (outcome !== 'PAID') throw new Error(`seedPaidTicket settle failed: ${outcome}`);
  const [ticket] = await db.select().from(tickets).where(eq(tickets.orderId, h.value.orderId));
  return { orderId: h.value.orderId, totalMinor: h.value.totalMinor, ticket: ticket! };
}

export async function seedSettledDemoOrder(
  db: Db,
  input: { userId: string; raceDayId: number; seatId: number; ref: string },
) {
  const paid = await seedPaidTicket(db, input);
  await db.update(orders).set({ status: 'cancelled' }).where(eq(orders.id, paid.orderId));
  return paid;
}
