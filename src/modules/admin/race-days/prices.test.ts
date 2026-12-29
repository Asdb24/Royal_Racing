import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { auditLogs, raceDays, raceDayStands, stands, users, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import type { Viewer } from '@/modules/identity';
import { updateStandPrices } from './prices';

let db: Db;
let admin: Viewer;
let customer: Viewer;

async function seedVenuePair() {
  const [venue] = await db
    .insert(venues)
    .values({
      slug: 'churchill-downs', nameEn: 'Churchill Downs', country: 'US', region: 'Kentucky',
      timezone: 'America/Kentucky/Louisville', lat: 38.2, lng: -85.77, surface: ['dirt'],
      direction: 'left', disciplines: ['gallop'], organiser: 'US', status: 'active',
      sourceUrl: 'https://www.kentuckyderby.com',
    })
    .returning();
  const [standA, standB] = await db
    .insert(stands)
    .values([
      { venueId: venue!.id, code: 'main', kind: 'reserved', capacity: 10, covered: true, trackView: 'main' },
      { venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 10, covered: true, trackView: 'finish' },
    ])
    .returning();
  const [otherVenue] = await db
    .insert(venues)
    .values({
      slug: 'belmont-park', nameEn: 'Belmont Park', country: 'US', region: 'New York',
      timezone: 'America/New_York', lat: 40.71, lng: -73.72, surface: ['dirt'],
      direction: 'left', disciplines: ['gallop'], organiser: 'US', status: 'active',
      sourceUrl: 'https://www.nyra.com',
    })
    .returning();
  const [foreignStand] = await db
    .insert(stands)
    .values({ venueId: otherVenue!.id, code: 'main', kind: 'reserved', capacity: 10, covered: false, trackView: 'main' })
    .returning();
  return { venue: venue!, standA: standA!, standB: standB!, foreignStand: foreignStand! };
}

async function seedDay(status: 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled' = 'on_sale') {
  const pair = await seedVenuePair();
  const [day] = await db
    .insert(raceDays)
    .values({
      slug: 'churchill-2027-05-01', venueId: pair.venue.id, onDate: '2027-05-01',
      firstRaceAt: new Date(Date.now() + 86_400_000 * 30), status, dateStatus: 'confirmed',
    })
    .returning();
  await db.insert(raceDayStands).values({
    raceDayId: day!.id, standId: pair.standA.id, venueId: pair.venue.id, priceMinor: 12000, currency: 'USD',
  });
  return { day: day!, standA: pair.standA, standB: pair.standB, foreignStand: pair.foreignStand };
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

describe('updateStandPrices', () => {
  it('enforces admin role, optimistic version, foreign stand rejection, and writes diff audit', async () => {
    const fx = await seedDay('on_sale');

    expect(
      await updateStandPrices(db, customer, {
        raceDayId: 99999,
        expectedVersion: 1,
        prices: [{ standId: fx.standA.id, priceMinor: 15000 }],
      }),
    ).toEqual({ ok: false, error: 'FORBIDDEN' });

    expect(
      await updateStandPrices(db, admin, {
        raceDayId: fx.day.id,
        expectedVersion: 1,
        prices: [{ standId: fx.foreignStand.id, priceMinor: 15000 }],
      }),
    ).toEqual({ ok: false, error: { code: 'INVALID_PRICE', standIds: [fx.foreignStand.id] } });

    expect(
      await updateStandPrices(db, admin, {
        raceDayId: fx.day.id,
        expectedVersion: 1,
        prices: [{ standId: fx.standA.id, priceMinor: 0 }],
      }),
    ).toEqual({ ok: false, error: { code: 'INVALID_PRICE', standIds: [fx.standA.id] } });

    const okRes = await updateStandPrices(db, admin, {
      raceDayId: fx.day.id,
      expectedVersion: 1,
      prices: [
        { standId: fx.standA.id, priceMinor: 15000 },
        { standId: fx.standB.id, priceMinor: 28000 },
      ],
    });
    expect(okRes).toEqual({ ok: true, value: { version: 2, changedCount: 2 } });

    const stale = await updateStandPrices(db, admin, {
      raceDayId: fx.day.id,
      expectedVersion: 1,
      prices: [{ standId: fx.standA.id, priceMinor: 19000 }],
    });
    expect(stale).toEqual({ ok: false, error: { code: 'STALE' } });

    const rows = await db
      .select()
      .from(raceDayStands)
      .where(eq(raceDayStands.raceDayId, fx.day.id));
    expect(rows).toHaveLength(2);
    const logs = await db.select().from(auditLogs);
    expect(logs).toHaveLength(1);
    expect(logs[0]?.action).toBe('race_day.prices');
  });

  it('rejects price edits on finished or cancelled race days', async () => {
    const fx = await seedDay('finished');
    expect(
      await updateStandPrices(db, admin, {
        raceDayId: fx.day.id,
        expectedVersion: 1,
        prices: [{ standId: fx.standA.id, priceMinor: 15000 }],
      }),
    ).toEqual({ ok: false, error: 'LOCKED_STATUS' });
  });
});
