import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import {
  auditLogs,
  orders,
  raceDays,
  raceDayStands,
  seats,
  stands,
  users,
  venues,
} from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { holdSeats } from '@/modules/booking';
import type { Viewer } from '@/modules/identity';
import { changeRaceDayStatus } from './race-days/status';
import { DEFAULT_SETTINGS, getSettings, updateSettings } from './settings';

let db: Db;
let admin: Viewer;
let customer: Viewer;

async function seedWorld() {
  const [venue] = await db
    .insert(venues)
    .values({
      slug: 'tokyo',
      nameEn: 'Tokyo',
      country: 'JP',
      region: 'Tokyo',
      timezone: 'Asia/Tokyo',
      lat: 35.66,
      lng: 139.48,
      surface: ['turf'],
      direction: 'left',
      disciplines: ['gallop'],
      organiser: 'JRA',
      status: 'active',
      sourceUrl: 'https://japanracing.jp/tokyo',
    })
    .returning();
  const [stand] = await db
    .insert(stands)
    .values({
      venueId: venue!.id,
      code: 'finish',
      kind: 'reserved',
      capacity: 10,
      covered: true,
      trackView: 'finish',
    })
    .returning();
  const [seat1, seat2] = await db
    .insert(seats)
    .values([
      { standId: stand!.id, block: 1, row: 'A', number: 1, type: 'standard' },
      { standId: stand!.id, block: 1, row: 'A', number: 2, type: 'standard' },
    ])
    .returning();
  const [day] = await db
    .insert(raceDays)
    .values({
      slug: 'tokyo-2027-05-30',
      venueId: venue!.id,
      onDate: '2027-05-30',
      firstRaceAt: new Date(Date.now() + 86_400_000 * 30),
      status: 'draft',
      dateStatus: 'confirmed',
    })
    .returning();
  await db.insert(raceDayStands).values({
    raceDayId: day!.id,
    standId: stand!.id,
    venueId: venue!.id,
    priceMinor: 30000,
    currency: 'JPY',
  });
  return { raceDayId: day!.id, seat1: seat1!.id, seat2: seat2!.id };
}

beforeEach(async () => {
  db = await createTestDb();
  await db.insert(users).values([
    {
      id: 'u-admin',
      name: 'Admin',
      email: 'admin@example.com',
      emailVerified: true,
      role: 'admin',
      locale: 'en',
    },
    {
      id: 'u-cust',
      name: 'Customer',
      email: 'cust@example.com',
      emailVerified: true,
      role: 'customer',
      locale: 'en',
    },
    {
      id: 'u-cust-2',
      name: 'Customer 2',
      email: 'cust2@example.com',
      emailVerified: true,
      role: 'customer',
      locale: 'en',
    },
  ]);
  admin = {
    id: 'u-admin',
    name: 'Admin',
    email: 'admin@example.com',
    emailVerified: true,
    role: 'admin',
    locale: 'en',
  };
  customer = {
    id: 'u-cust',
    name: 'Customer',
    email: 'cust@example.com',
    emailVerified: true,
    role: 'customer',
    locale: 'en',
  };
});

describe('admin settings', () => {
  it('returns defaults and enforces admin role before validation', async () => {
    expect(await getSettings(db, null)).toEqual({ ok: false, error: 'UNAUTHENTICATED' });
    expect(await getSettings(db, customer)).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(
      await updateSettings(db, customer, { expectedVersion: 1, values: { ...DEFAULT_SETTINGS, holdMinutes: -5 } }),
    ).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(await getSettings(db, admin)).toEqual({ ok: true, value: { version: 1, values: DEFAULT_SETTINGS } });
  });

  it('rejects invalid fields and stale versions without overwriting or writing audit logs', async () => {
    const invalid = await updateSettings(db, admin, {
      expectedVersion: 1,
      values: {
        holdMinutes: 0, holdExtensions: 11, ticketsPerDay: 25, salesCloseMinutes: -1,
        transferExpiryHours: 200, waitlistOfferMinutes: 200, ballotClaimHours: 48, maxAlertsPerUser: 50,
        refundFullHours: 24, refundPartialHours: 48, refundPartialBps: 10001,
      },
    });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok && typeof invalid.error === 'object' && invalid.error.code === 'INVALID') {
      expect(Object.keys(invalid.error.fields).sort()).toEqual([
        'holdExtensions', 'holdMinutes', 'refundPartialBps',
        'refundPartialHours', 'salesCloseMinutes', 'ticketsPerDay',
        'transferExpiryHours', 'waitlistOfferMinutes',
      ]);
    } else {
      throw new Error('Expected INVALID error');
    }
    expect(await updateSettings(db, admin, { expectedVersion: 1, values: { ...DEFAULT_SETTINGS, holdMinutes: 15 } })).toEqual({
      ok: true, value: { version: 2, values: { ...DEFAULT_SETTINGS, holdMinutes: 15 } },
    });
    expect(await updateSettings(db, admin, { expectedVersion: 1, values: { ...DEFAULT_SETTINGS, holdMinutes: 20 } })).toEqual({
      ok: false, error: { code: 'STALE' },
    });
    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(1);
    expect(logs[0]?.before).toEqual({ holdMinutes: 10 });
    expect(logs[0]?.after).toEqual({ holdMinutes: 15 });
  });
});

describe('admin settings effect on holds and refund policy snapshots', () => {
  it('applies new holdMinutes to future holds only and keeps snapshotted refundPolicy unchanged', async () => {
    const world = await seedWorld();
    expect((await changeRaceDayStatus(db, admin, { raceDayId: world.raceDayId, from: 'draft', to: 'on_sale' })).ok).toBe(true);
    const hold1 = await holdSeats(db, { userId: 'u-cust', raceDayId: world.raceDayId, seatIds: [world.seat1], locale: 'en' });
    expect(hold1.ok).toBe(true);
    if (!hold1.ok) return;
    const [orderBefore] = await db.select().from(orders).where(eq(orders.id, hold1.value.orderId));
    expect((await updateSettings(db, admin, {
      expectedVersion: 1,
      values: { ...DEFAULT_SETTINGS, holdMinutes: 25, refundFullHours: 240, refundPartialHours: 72, refundPartialBps: 4000 },
    })).ok).toBe(true);
    const [orderAfter] = await db.select().from(orders).where(eq(orders.id, hold1.value.orderId));
    expect(orderAfter?.expiresAt.getTime()).toBe(orderBefore?.expiresAt.getTime());
    const hold2 = await holdSeats(db, { userId: 'u-cust-2', raceDayId: world.raceDayId, seatIds: [world.seat2], locale: 'en' });
    expect(hold2.ok).toBe(true);
    if (hold2.ok) {
      const durationMin = (hold2.value.expiresAt.getTime() - Date.now()) / 60_000;
      expect(durationMin).toBeGreaterThan(23);
      expect(durationMin).toBeLessThan(26);
    }
    const [day] = await db.select().from(raceDays).where(eq(raceDays.id, world.raceDayId));
    expect(day?.refundPolicy).toEqual({ fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 });
  });
});
