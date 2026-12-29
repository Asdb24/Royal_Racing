import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { users } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import type { Viewer } from '@/modules/identity';
import { createAdminVenue, getAdminVenueEvent } from './index';

let pgDb: PgTestDb;
let db: Db;
let admin: Viewer;

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

afterAll(async () => {
  await pgDb.drop();
});

beforeEach(async () => {
  await db.execute(sql`
    TRUNCATE TABLE
      venue_event_horses, venue_events, horse_jockeys, horse_titles, horses, jockeys,
      race_day_stands, races, race_days, race_series, seats, stands, venues
    RESTART IDENTITY CASCADE
  `);
  await db
    .insert(users)
    .values([
      {
        id: 'u-adm-bounds',
        name: 'Bounds Admin',
        email: 'bounds@example.com',
        emailVerified: true,
        role: 'admin',
        locale: 'en',
      },
    ])
    .onConflictDoUpdate({ target: users.id, set: { role: sql`excluded.role` } });
  admin = {
    id: 'u-adm-bounds',
    name: 'Bounds Admin',
    email: 'bounds@example.com',
    emailVerified: true,
    role: 'admin',
    locale: 'en',
  };
});

describe('getAdminVenueEvent int4 bounds guard', () => {
  it('returns null without PG int4 overflow for out-of-range event IDs', async () => {
    const venue = await createAdminVenue(db, admin, {
      slug: 'bounds-venue',
      name_en: 'Bounds Racecourse',
      name_ja: '',
      country: 'JP',
      region: 'Tokyo',
      timezone: 'Asia/Tokyo',
      lat: '35.66',
      lng: '139.48',
      surface: 'turf',
      direction: 'left',
      discipline: 'gallop',
      organiser: 'JRA',
      status: 'active',
      circumference_m: '2000',
      source_url: 'https://japanracing.jp/bounds',
    });
    expect(venue.ok).toBe(true);

    for (const badId of [2_147_483_648, 9_999_999_999, 0, -1]) {
      const res = await getAdminVenueEvent(db, admin, {
        venueSlug: 'bounds-venue',
        eventId: badId,
      });
      expect(res).toEqual({ ok: true, value: null });
    }
  });
});
