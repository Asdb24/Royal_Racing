import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import {
  payments,
  raceDays,
  raceDayStands,
  seats,
  stands,
  tickets,
  users,
  venues,
} from '@/db/schema';
import { buildStandSeats, holdGeneral, holdSeats } from '@/modules/booking';
import type { Viewer } from '@/modules/identity';
import { settlePayment } from '@/modules/payments';

export interface WaitlistTestWorld {
  venueId: number;
  raceDayId: number;
  raceDaySlug: string;
  finishStandId: number;
  standingStandId: number;
  finishSeats: number[];
  standingSeats: number[];
  admin: Viewer;
  demoAdmin: Viewer;
  users: string[];
  demoUsers: string[];
  unverifiedUser: string;
}

export async function dbNow(db: Db): Promise<Date> {
  const res = (await db.execute(sql`SELECT clock_timestamp() AS now`)) as {
    rows: Array<{ now: Date | string }>;
  };
  return new Date(res.rows[0]!.now);
}

async function seedWaitlistUsers(db: Db, userCount: number, now: Date) {
  const admin: Viewer = {
    id: 'wl-admin', name: 'WL Admin', email: 'wl-admin@example.com',
    emailVerified: true, role: 'admin', locale: 'en', isDemo: false,
  };
  const demoAdmin: Viewer = {
    id: 'wl-demo-admin', name: 'WL Demo Admin', email: 'wl-demo-admin@demo.invalid',
    emailVerified: true, role: 'admin', locale: 'en', isDemo: true, demoKind: 'admin',
  };
  const userIds = Array.from({ length: userCount }, (_, i) => `wl-u${i + 1}`);
  const demoUserIds = ['wl-demo-1', 'wl-demo-2'];
  const exp = new Date(now.getTime() + 86_400_000);
  await db.insert(users).values([
    { id: admin.id, name: admin.name, email: admin.email, emailVerified: true, role: 'admin', locale: 'en' },
    { id: demoAdmin.id, name: demoAdmin.name, email: demoAdmin.email, emailVerified: true, role: 'admin', locale: 'en', isDemo: true, demoKind: 'admin', demoExpiresAt: exp },
    { id: 'wl-unverified', name: 'Unverified', email: 'wl-unv@example.com', emailVerified: false, role: 'customer', locale: 'en' },
    ...demoUserIds.map((id) => ({
      id, name: `Demo ${id}`, email: `${id}@demo.invalid`, emailVerified: true,
      role: 'customer' as const, locale: 'en' as const, isDemo: true, demoKind: 'customer' as const, demoExpiresAt: exp,
    })),
    ...userIds.map((id, idx) => ({
      id, name: `User ${id}`, email: `${id}@example.com`, emailVerified: true,
      role: 'customer' as const,
      locale: idx % 3 === 1 ? ('ja' as const) : idx % 3 === 2 ? ('vi' as const) : ('en' as const),
    })),
  ]);
  return { admin, demoAdmin, users: userIds, demoUsers: demoUserIds, unverifiedUser: 'wl-unverified' };
}

export async function seedWaitlistWorld(
  db: Db,
  opts: { finishCapacity?: number; standingCapacity?: number; userCount?: number } = {},
): Promise<WaitlistTestWorld> {
  const now = await dbNow(db);
  const finishCapacity = opts.finishCapacity ?? 4;
  const standingCapacity = opts.standingCapacity ?? 2;
  const userCount = opts.userCount ?? 12;

  const [venue] = await db.insert(venues).values({
    slug: 'tokyo-wl', nameEn: 'Tokyo Racecourse', nameJa: '東京競馬場',
    country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo', lat: 35.66, lng: 139.48,
    surface: ['turf'], direction: 'left', disciplines: ['gallop'], organiser: 'JRA',
    status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [finishStand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: finishCapacity, covered: true, trackView: 'finish',
  }).returning();
  const [standingStand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'standing', kind: 'general', capacity: standingCapacity, covered: false, trackView: 'rail',
  }).returning();

  const finishSeatSpecs = opts.finishCapacity !== undefined
    ? Array.from({ length: finishCapacity }, (_, i) => ({
        block: 1 as const, row: 'E', number: i + 1, type: 'standard' as const,
      }))
    : buildStandSeats({ kind: 'reserved', capacity: 12 }).filter((s) => s.type === 'standard').slice(0, finishCapacity);
  const finishRows = await db.insert(seats).values(
    finishSeatSpecs.map((s) => ({ standId: finishStand!.id, ...s })),
  ).returning({ id: seats.id });
  const standingRows = await db.insert(seats).values(
    buildStandSeats({ kind: 'general', capacity: standingCapacity }).map((s) => ({ standId: standingStand!.id, ...s })),
  ).returning({ id: seats.id });

  const [day] = await db.insert(raceDays).values({
    slug: 'tokyo-wl-day', venueId: venue!.id, onDate: '2027-05-30',
    firstRaceAt: new Date(now.getTime() + 10 * 86_400_000),
    status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  await db.insert(raceDayStands).values([
    { raceDayId: day!.id, standId: finishStand!.id, venueId: venue!.id, priceMinor: 10000, currency: 'JPY' },
    { raceDayId: day!.id, standId: standingStand!.id, venueId: venue!.id, priceMinor: 2000, currency: 'JPY' },
  ]);
  const people = await seedWaitlistUsers(db, userCount, now);
  return {
    venueId: venue!.id, raceDayId: day!.id, raceDaySlug: day!.slug,
    finishStandId: finishStand!.id, standingStandId: standingStand!.id,
    finishSeats: finishRows.map((r) => r.id), standingSeats: standingRows.map((r) => r.id),
    ...people,
  };
}

export async function buyReservedSeats(
  db: Db,
  input: { userId: string; raceDayId: number; seatIds: number[]; ref: string },
) {
  const held = await holdSeats(db, {
    userId: input.userId, raceDayId: input.raceDayId, seatIds: input.seatIds, locale: 'en',
  });
  if (!held.ok) throw new Error(`buyReservedSeats hold failed: ${held.error.code}`);
  await db.insert(payments).values({
    orderId: held.value.orderId, gateway: 'simulator', gatewayRef: input.ref,
    amountMinor: held.value.totalMinor, currency: held.value.currency, status: 'open',
  });
  const outcome = await settlePayment(db, {
    gateway: 'simulator', eventId: `ev_${input.ref}`, gatewayRef: input.ref,
    type: 'succeeded', amountMinor: held.value.totalMinor, currency: held.value.currency,
    chargeRef: `ch_${input.ref}`, paidAt: new Date(),
  });
  if (outcome !== 'PAID') throw new Error(`buyReservedSeats settle failed: ${outcome}`);
  const tRows = await db.select().from(tickets).where(sql`order_id = ${held.value.orderId}`);
  return { order: held.value, tickets: tRows };
}

export async function buyStandingSeats(
  db: Db,
  input: { userId: string; raceDayId: number; standId: number; count: number; ref: string },
) {
  const held = await holdGeneral(db, {
    userId: input.userId, raceDayId: input.raceDayId, standId: input.standId, count: input.count, locale: 'en',
  });
  if (!held.ok) throw new Error(`buyStandingSeats hold failed: ${held.error.code}`);
  await db.insert(payments).values({
    orderId: held.value.orderId, gateway: 'simulator', gatewayRef: input.ref,
    amountMinor: held.value.totalMinor, currency: held.value.currency, status: 'open',
  });
  const outcome = await settlePayment(db, {
    gateway: 'simulator', eventId: `ev_${input.ref}`, gatewayRef: input.ref,
    type: 'succeeded', amountMinor: held.value.totalMinor, currency: held.value.currency,
    chargeRef: `ch_${input.ref}`, paidAt: new Date(),
  });
  if (outcome !== 'PAID') throw new Error(`buyStandingSeats settle failed: ${outcome}`);
  const tRows = await db.select().from(tickets).where(sql`order_id = ${held.value.orderId}`);
  return { order: held.value, tickets: tRows };
}

export async function truncateWaitlistWorld(db: Db): Promise<void> {
  // audit_logs and invoices reject TRUNCATE/DELETE via triggers, so turn user triggers off inside one transaction.
  await db.transaction(async (tx) => {
    await tx.execute(sql`ALTER TABLE audit_logs DISABLE TRIGGER USER`);
    await tx.execute(sql`ALTER TABLE invoices DISABLE TRIGGER USER`);
    await tx.execute(sql`
      TRUNCATE TABLE
        outbox, refunds, invoices, tickets, ticket_transfers, payment_events, payments,
        order_add_ons, order_items, seat_claims, waitlist_entries, orders,
        lottery_entries, lotteries, race_day_stands, races, race_days,
        race_series, seats, stands, venues, sessions, accounts, verifications, users, audit_logs
      RESTART IDENTITY CASCADE
    `);
    await tx.execute(sql`ALTER TABLE invoices ENABLE TRIGGER USER`);
    await tx.execute(sql`ALTER TABLE audit_logs ENABLE TRIGGER USER`);
  });
}
