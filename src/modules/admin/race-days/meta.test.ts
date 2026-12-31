import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { enableDemoModeForTest } from '@/modules/demo/demo-test-fixtures';
import type { Viewer } from '@/modules/identity';

enableDemoModeForTest();
import { dbNow, seedPackageWorld, type PackageTestWorld } from '@/modules/packages/package-test-fixtures';
import { getAdminRaceDayCurrency, getAdminRaceDayTimezone } from './meta';

let db: Db;
let fx: PackageTestWorld;
let usDayId: number;
let customer: Viewer;

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedPackageWorld(db);
  const now = await dbNow(db);
  const [usVenue] = await db.insert(venues).values({
    slug: 'churchill-meta',
    nameEn: 'Churchill Downs',
    country: 'US',
    region: 'Kentucky',
    timezone: 'America/New_York',
    lat: 38.2,
    lng: -85.77,
    surface: ['dirt'],
    direction: 'left',
    disciplines: ['gallop'],
    organiser: 'US',
    status: 'active',
    sourceUrl: 'https://www.churchilldowns.com',
  }).returning({ id: venues.id });
  const [usDay] = await db.insert(raceDays).values({
    slug: 'churchill-meta-d1',
    venueId: usVenue!.id,
    onDate: '2027-05-01',
    firstRaceAt: new Date(now.getTime() + 30 * 86_400_000),
    status: 'on_sale',
    dateStatus: 'confirmed',
  }).returning({ id: raceDays.id });
  usDayId = usDay!.id;
  customer = {
    id: fx.users[0]!,
    name: 'Customer',
    email: 'u1@example.com',
    emailVerified: true,
    role: 'customer',
    locale: 'en',
    isDemo: false,
  };
});

describe('getAdminRaceDayTimezone and getAdminRaceDayCurrency', () => {
  it('rejects unauthenticated and non-admin viewers', async () => {
    expect(await getAdminRaceDayTimezone(db, null, fx.dayIds[0])).toEqual({ ok: false, error: 'UNAUTHENTICATED' });
    expect(await getAdminRaceDayCurrency(db, null, fx.dayIds[0])).toEqual({ ok: false, error: 'UNAUTHENTICATED' });
    expect(await getAdminRaceDayTimezone(db, customer, fx.dayIds[0])).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(await getAdminRaceDayCurrency(db, customer, fx.dayIds[0])).toEqual({ ok: false, error: 'FORBIDDEN' });
  });

  it('returns venue timezone and currency for real and demo admins', async () => {
    expect(await getAdminRaceDayTimezone(db, fx.admin, fx.dayIds[0])).toEqual({ ok: true, value: 'Asia/Tokyo' });
    expect(await getAdminRaceDayCurrency(db, fx.admin, fx.dayIds[0])).toEqual({ ok: true, value: 'JPY' });

    expect(await getAdminRaceDayTimezone(db, fx.admin, usDayId)).toEqual({ ok: true, value: 'America/New_York' });
    expect(await getAdminRaceDayCurrency(db, fx.admin, usDayId)).toEqual({ ok: true, value: 'USD' });

    expect(await getAdminRaceDayTimezone(db, fx.demoAdmin, usDayId)).toEqual({ ok: true, value: 'America/New_York' });
    expect(await getAdminRaceDayCurrency(db, fx.demoAdmin, usDayId)).toEqual({ ok: true, value: 'USD' });
  });

  it('returns ok with null for invalid or missing race day ids', async () => {
    expect(await getAdminRaceDayTimezone(db, fx.admin, 0)).toEqual({ ok: true, value: null });
    expect(await getAdminRaceDayCurrency(db, fx.admin, -5)).toEqual({ ok: true, value: null });
    expect(await getAdminRaceDayTimezone(db, fx.admin, 999_999)).toEqual({ ok: true, value: null });
    expect(await getAdminRaceDayCurrency(db, fx.admin, 999_999)).toEqual({ ok: true, value: null });
  });
});
