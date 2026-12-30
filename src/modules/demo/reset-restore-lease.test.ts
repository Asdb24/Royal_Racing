import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { raceDays, raceDayStands, settings, stands, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { DEFAULT_BOOKING_LIMITS } from '@/lib/booking-limits';
import { readDemoLastResetAt, runDemoReset } from './index';

async function seedDirtyDay(db: Awaited<ReturnType<typeof createTestDb>>) {
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo', nameEn: 'Tokyo', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
    lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left', disciplines: ['gallop'],
    organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [stand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 10, covered: true, trackView: 'finish',
  }).returning();
  const [day] = await db.insert(raceDays).values({
    slug: 'tokyo-2027-05-30', venueId: venue!.id, onDate: '2027-05-30',
    firstRaceAt: new Date(Date.now() + 14 * 86_400_000),
    status: 'closed', gateOpen: true, dateStatus: 'confirmed',
  }).returning();
  await db.insert(raceDayStands).values({
    raceDayId: day!.id, standId: stand!.id, venueId: venue!.id, priceMinor: 77777, currency: 'JPY',
  });
  return { venue: venue!, day: day! };
}

async function stealLease(db: Awaited<ReturnType<typeof createTestDb>>) {
  await db.execute(sql`
    UPDATE settings
    SET value = jsonb_build_object('runId', 'intruder', 'lockedUntil', (clock_timestamp() + interval '10 minutes')::text)
    WHERE key = 'demo_reset_lock'
  `);
}

describe('REV-NR7-RESTORE-LEASE checks lease between restore sub-steps', () => {
  it('stops before restoreRaceDaysAndPrices when lease is stolen after_restore_settings', async () => {
    const db = await createTestDb();
    const { day } = await seedDirtyDay(db);
    await db.execute(sql`UPDATE settings SET value = '25'::jsonb WHERE key = 'hold_minutes'`);
    const earlier = new Date('2026-01-01T03:00:00.000Z');
    await db.execute(sql`INSERT INTO settings (key, value, version) VALUES ('demo_last_reset_at', to_jsonb(${earlier.toISOString()}::text), 1)`);

    const res = await runDemoReset(db, {
      demoMode: true,
      dataDir: null,
      hooks: {
        onStep: async (step) => {
          if (step === 'after_restore_settings') await stealLease(db);
        },
      },
    });

    expect(res).toEqual({ ok: false, error: 'LEASE_LOST' });
    const [hold] = await db.select().from(settings).where(eq(settings.key, 'hold_minutes'));
    expect(hold?.value).toBe(DEFAULT_BOOKING_LIMITS.holdMinutes);
    const [afterDay] = await db.select().from(raceDays).where(eq(raceDays.id, day.id));
    expect(afterDay?.status).toBe('closed');
    expect(afterDay?.gateOpen).toBe(true);
    const [afterPrice] = await db.select().from(raceDayStands).where(eq(raceDayStands.raceDayId, day.id));
    expect(afterPrice?.priceMinor).toBe(77777);
    expect((await readDemoLastResetAt(db))?.toISOString()).toBe(earlier.toISOString());
  });

  it('stops before importAll when lease is stolen after_restore_race_days', async () => {
    const db = await createTestDb();
    const { venue } = await seedDirtyDay(db);
    const earlier = new Date('2026-01-01T03:00:00.000Z');
    await db.execute(sql`INSERT INTO settings (key, value, version) VALUES ('demo_last_reset_at', to_jsonb(${earlier.toISOString()}::text), 1)`);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-nr7-restore-'));
    try {
      fs.writeFileSync(
        path.join(dir, 'venues.csv'),
        'slug,name_en,name_ja,country,region,timezone,lat,lng,surface,direction,discipline,organiser,status,circumference_m,source_url\n' +
          'tokyo,Tokyo Restored,東京競馬場,JP,Tokyo,Asia/Tokyo,35.66,139.48,turf,left,gallop,JRA,active,2083,https://japanracing.jp/tokyo\n',
      );
      const res = await runDemoReset(db, {
        demoMode: true,
        dataDir: dir,
        hooks: {
          onStep: async (step) => {
            if (step === 'after_restore_race_days') await stealLease(db);
          },
        },
      });
      expect(res).toEqual({ ok: false, error: 'LEASE_LOST' });
      const [afterVenue] = await db.select().from(venues).where(eq(venues.id, venue.id));
      expect(afterVenue?.nameEn).toBe('Tokyo');
      expect((await readDemoLastResetAt(db))?.toISOString()).toBe(earlier.toISOString());
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
