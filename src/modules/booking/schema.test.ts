import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { queryRows, type Db } from '@/db/client';
import { getRootErrorMessage } from '@/db/error';
import {
  orderItems,
  orders,
  raceDays,
  raceSeries,
  races,
  seatClaims,
  seats,
  settings,
  stands,
  users,
  venues,
} from '@/db/schema';
import { seedSchemaBase } from '@/db/schema-test-fixtures';
import { createTestDb } from '@/db/testing';
import { importAll } from '@/importer/plan';
import { RACES_HEADER, seedMinimalSeason, writeFixtureFile } from '@/importer/test-fixtures';
import { checkRaceDayOpen } from './hold-tx';
import { getLimits } from './limits';

let db: Db;

async function insertUser(id = 'u-1', email = `${id}@example.com`) {
  const [user] = await db
    .insert(users)
    .values({ id, name: 'Test User', email, emailVerified: true })
    .returning();
  return user!;
}

async function seedOrderGraph() {
  const base = await seedSchemaBase(db);
  const [day] = await db
    .insert(raceDays)
    .values({
      slug: 'tokyo-2027-05-30',
      venueId: base.venueId,
      onDate: '2027-05-30',
      firstRaceAt: new Date('2027-05-30T01:00:00Z'),
      dateStatus: 'confirmed',
    })
    .returning();
  await db.insert(races).values({
    seriesId: base.seriesId,
    raceDayId: day!.id,
    season: 2027,
    grade: 'G1',
    distanceM: 2400,
    surface: 'turf',
    sourceGroup: 'jra-graded',
    sourceUrl: 'https://jra.jp/2027',
  });
  const [seat] = await db
    .insert(seats)
    .values({ standId: base.standId, block: 1, row: 'E', number: 8, type: 'standard' })
    .returning();
  const user = await insertUser('u-restrict');
  const [order] = await db
    .insert(orders)
    .values({
      code: 'RRABCDEFGH',
      userId: user.id,
      raceDayId: day!.id,
      status: 'pending',
      currency: 'JPY',
      totalMinor: 12000,
      locale: 'en',
      expiresAt: new Date(Date.now() + 600_000),
    })
    .returning();
  await db.insert(orderItems).values({
    orderId: order!.id,
    raceDayId: day!.id,
    seatId: seat!.id,
    standId: base.standId,
    priceMinor: 12000,
    currency: 'JPY',
  });
  await db.insert(seatClaims).values({
    raceDayId: day!.id,
    seatId: seat!.id,
    userId: user.id,
    orderId: order!.id,
    state: 'held',
    expiresAt: new Date(Date.now() + 600_000),
  });
  return { ...base, day: day!, seat: seat!, user, order: order! };
}

beforeEach(async () => {
  db = await createTestDb();
});

describe('booking settings and defaults', () => {
  it('seeds default booking limits in settings table from migration', async () => {
    expect(await getLimits(db)).toEqual({
      holdMinutes: 10,
      ticketsPerDay: 6,
      salesCloseMinutes: 60,
      holdExtensions: 2,
    });

    await db
      .update(settings)
      .set({ value: 15 })
      .where(eq(settings.key, 'hold_minutes'));
    expect((await getLimits(db)).holdMinutes).toBe(15);
  });

  it('defaults race_days.status to draft when omitted', async () => {
    const base = await seedSchemaBase(db);
    const [day] = await db
      .insert(raceDays)
      .values({
        slug: 'tokyo-draft-check',
        venueId: base.venueId,
        onDate: '2027-06-01',
        firstRaceAt: new Date('2027-06-01T01:00:00Z'),
        dateStatus: 'confirmed',
      })
      .returning();
    expect(day!.status).toBe('draft');
  });

  it('closes sales at exact salesCloseMinutes boundary and keeps open 1ms earlier', async () => {
    const base = await seedSchemaBase(db);
    const firstRaceAt = new Date('2027-06-01T10:00:00.000Z');
    const [day] = await db
      .insert(raceDays)
      .values({
        slug: 'tokyo-cutoff-check',
        venueId: base.venueId,
        onDate: '2027-06-01',
        firstRaceAt,
        status: 'on_sale',
        dateStatus: 'confirmed',
      })
      .returning();
    const limits = await getLimits(db);
    const exactCutoff = new Date(firstRaceAt.getTime() - limits.salesCloseMinutes * 60_000);
    expect(await checkRaceDayOpen(db, day!.id, exactCutoff, limits)).toBe('CLOSED');
    expect(await checkRaceDayOpen(db, day!.id, new Date(exactCutoff.getTime() - 1), limits)).toBe('OPEN');
    expect(await checkRaceDayOpen(db, day!.id, new Date(exactCutoff.getTime() + 1), limits)).toBe('CLOSED');
  });
});

describe('booking seat import and idempotency', () => {
  it('creates seats matching total stand capacity and stays idempotent on re-import', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-seats-imp-'));
    try {
      seedMinimalSeason(dir);
      const first = await importAll(db, dir, { write: true });
      expect(first.ok).toBe(true);

      const countSeats = async () =>
        Number((await queryRows<{ c: number }>(db, sql`SELECT count(*)::int AS c FROM seats`))[0]!.c);
      const sumCapacity = async () =>
        Number(
          (await queryRows<{ c: number }>(db, sql`SELECT coalesce(sum(capacity), 0)::int AS c FROM stands`))[0]!.c,
        );

      const before = await countSeats();
      expect(before).toBe(await sumCapacity());
      expect(before).toBeGreaterThan(0);

      const importedDays = await db.select().from(raceDays);
      expect(importedDays.every((d) => d.status === 'on_sale')).toBe(true);

      const second = await importAll(db, dir, { write: true });
      expect(second.ok).toBe(true);
      expect(await countSeats()).toBe(before);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('booking order pending constraints', () => {
  it('rejects second pending order for the same user and pending without userId', async () => {
    const g = await seedOrderGraph();
    await expect(
      db.insert(orders).values({
        code: 'RRJKLMNPQR', userId: g.user.id, raceDayId: g.day.id, status: 'pending',
        currency: 'JPY', totalMinor: 12000, locale: 'en', expiresAt: new Date(Date.now() + 600_000),
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(orders).values({
        code: 'RRSTUVWXYZ', userId: null, raceDayId: g.day.id, status: 'pending',
        currency: 'JPY', totalMinor: 12000, locale: 'en', expiresAt: new Date(Date.now() + 600_000),
      }),
    ).rejects.toThrow();
  });
});

describe('booking claim and order field constraints', () => {
  it('rejects invalid seat_claims expiry state, negative totals, and bad order codes', async () => {
    const g = await seedOrderGraph();
    const [seat2] = await db
      .insert(seats)
      .values({ standId: g.standId, block: 1, row: 'E', number: 9, type: 'standard' })
      .returning();

    await expect(
      db.insert(seatClaims).values({
        raceDayId: g.day.id, seatId: seat2!.id, userId: g.user.id, orderId: g.order.id,
        state: 'sold', expiresAt: new Date(Date.now() + 600_000),
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(seatClaims).values({
        raceDayId: g.day.id, seatId: seat2!.id, userId: g.user.id, orderId: g.order.id,
        state: 'held', expiresAt: null,
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(orders).values({
        code: 'RR0O1IABCD', userId: g.user.id, raceDayId: g.day.id, status: 'cancelled',
        currency: 'JPY', totalMinor: 100, locale: 'en', expiresAt: new Date(),
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(orders).values({
        code: 'RR23456789', userId: g.user.id, raceDayId: g.day.id, status: 'cancelled',
        currency: 'JPY', totalMinor: -1, locale: 'en', expiresAt: new Date(),
      }),
    ).rejects.toThrow();
  });
});

async function seedPaidOrderOnDay(raceDaySlug: string, userId: string) {
  const [day] = await db.select().from(raceDays).where(eq(raceDays.slug, raceDaySlug));
  const [stand] = await db.select().from(stands).where(eq(stands.venueId, day!.venueId));
  const [seat] = await db.select().from(seats).where(eq(seats.standId, stand!.id));
  const user = await insertUser(userId);
  const [order] = await db
    .insert(orders)
    .values({
      code: 'RR23456789', userId: user.id, raceDayId: day!.id, status: 'paid',
      currency: 'JPY', totalMinor: 4000, locale: 'ja', expiresAt: new Date(),
    })
    .returning();
  await db.insert(orderItems).values({
    orderId: order!.id, raceDayId: day!.id, seatId: seat!.id, standId: stand!.id, priceMinor: 4000, currency: 'JPY',
  });
  await db.insert(seatClaims).values({
    raceDayId: day!.id, seatId: seat!.id, userId: user.id, orderId: order!.id, state: 'sold', expiresAt: null,
  });
}

describe('booking foreign key restrict protection', () => {
  it('blocks deleting venue, race_day, series, stand, or seat when orders exist', async () => {
    const g = await seedOrderGraph();
    for (const op of [
      () => db.delete(venues).where(eq(venues.id, g.venueId)),
      () => db.delete(raceDays).where(eq(raceDays.id, g.day.id)),
      () => db.delete(raceSeries).where(eq(raceSeries.id, g.seriesId)),
      () => db.delete(stands).where(eq(stands.id, g.standId)),
      () => db.delete(seats).where(eq(seats.id, g.seat.id)),
    ]) {
      let err: unknown;
      try {
        await op();
      } catch (e) {
        err = e;
      }
      expect(err).toBeDefined();
      expect(getRootErrorMessage(err)).toMatch(/foreign key|violates/i);
    }
    expect(await db.select().from(orders)).toHaveLength(1);
    expect(await db.select().from(orderItems)).toHaveLength(1);
    expect(await db.select().from(seatClaims)).toHaveLength(1);
  });
});

describe('booking importer coexistence with orders', () => {
  it('keeps a race where it is while its day has a paid order, and keeps the old day for a refunded one', async () => {
    const now = new Date('2026-12-01T00:00:00Z');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-reimport-order-'));
    const writeSeason = (onDate: string, dateStatus: 'tentative' | 'confirmed') =>
      writeFixtureFile(
        dir,
        'seasons/2027/jra-listed.csv',
        `${RACES_HEADER}\njunior-cup,Junior Cup,ジュニアカップ,nakayama,${onDate},${dateStatus},L,,turf,1600,false,,https://jra.jp/2027\n`,
      );
    const readDays = () => db.select({ slug: raceDays.slug, status: raceDays.status }).from(raceDays).orderBy(raceDays.slug);
    try {
      seedMinimalSeason(dir);
      writeSeason('2027-01-04', 'tentative');
      expect((await importAll(db, dir, { write: true, now })).ok).toBe(true);
      await seedPaidOrderOnDay('nakayama-2027-01-04', 'u-imp');
      const daysBefore = await readDays();

      writeSeason('2027-01-11', 'confirmed');
      await expect(importAll(db, dir, { write: true, now })).rejects.toThrow(/junior-cup.*nakayama-2027-01-04/);
      expect(await readDays()).toEqual(daysBefore);
      expect(await db.select().from(seatClaims)).toHaveLength(1);

      await db.delete(seatClaims);
      await db.update(orders).set({ status: 'refunded' });
      expect((await importAll(db, dir, { write: true, now })).ok).toBe(true);
      expect(await db.select().from(orders)).toHaveLength(1);
      expect(await readDays()).toContainEqual({ slug: 'nakayama-2027-01-04', status: 'cancelled' });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
