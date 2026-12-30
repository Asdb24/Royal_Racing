import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { orders, raceDays, settings, users, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { runDemoReset } from './index';

async function seedDemoState() {
  const db = await createTestDb();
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
  const [day] = await db
    .insert(raceDays)
    .values({
      slug: 'tokyo-2027-05-30',
      venueId: venue!.id,
      onDate: '2027-05-30',
      firstRaceAt: new Date(Date.now() + 10 * 86_400_000),
      status: 'closed',
      dateStatus: 'confirmed',
    })
    .returning();
  await db.insert(users).values({
    id: 'demo-cust-expired',
    name: 'Demo Visitor',
    email: 'expired@demo.royal-racing.invalid',
    emailVerified: true,
    isDemo: true,
    demoKind: 'customer',
    demoExpiresAt: new Date(Date.now() - 3_600_000),
  });
  await db.insert(orders).values({
    code: 'RR23456789',
    userId: 'demo-cust-expired',
    raceDayId: day!.id,
    status: 'cancelled',
    currency: 'JPY',
    totalMinor: 5000,
    locale: 'en',
    expiresAt: new Date(Date.now() - 3_600_000),
    isDemo: true,
  });
  await db.execute(sql`
    INSERT INTO settings (key, value, version)
    VALUES ('hold_minutes', '25'::jsonb, 2)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, version = EXCLUDED.version
  `);
  return { db };
}

describe('runDemoReset disabled when DEMO_MODE is off', () => {
  it('returns DEMO_MODE_DISABLED and leaves DB untouched', async () => {
    const { db } = await seedDemoState();
    const result = await runDemoReset(db, { demoMode: false });
    expect(result).toEqual({ ok: false, error: 'DEMO_MODE_DISABLED' });
    expect(await db.select().from(orders)).toHaveLength(1);
    expect(await db.select().from(users)).toHaveLength(1);
    expect((await db.select().from(raceDays))[0]?.status).toBe('closed');
    const [holdSetting] = await db
      .select()
      .from(settings)
      .where(sql`${settings.key} = 'hold_minutes'`);
    expect(holdSetting?.value).toBe(25);
  });
});
