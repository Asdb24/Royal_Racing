import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays, raceSeries, races, users, venueEvents, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import type { Viewer } from '@/modules/identity';
import { updateAdminVenue } from './venues';

let db: Db;
let admin: Viewer;
let venueId: number;
let venueVersion: number;

const baseInput = {
  slug: 'tokyo',
  name_en: 'Tokyo Racecourse',
  name_ja: '東京競馬場',
  country: 'JP',
  region: 'Tokyo',
  timezone: 'Asia/Tokyo',
  lat: '35.6625',
  lng: '139.485',
  surface: 'turf',
  direction: 'left',
  discipline: 'gallop',
  organiser: 'JRA',
  status: 'active',
  circumference_m: '2083',
  source_url: 'https://japanracing.jp/tokyo',
};

beforeEach(async () => {
  db = await createTestDb();
  await db.insert(users).values({
    id: 'adm-vcg', name: 'Admin', email: 'adm-vcg@example.com', emailVerified: true, role: 'admin', locale: 'en',
  });
  admin = { id: 'adm-vcg', name: 'Admin', email: 'adm-vcg@example.com', emailVerified: true, role: 'admin', locale: 'en' };
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo', nameEn: 'Tokyo Racecourse', nameJa: '東京競馬場', country: 'JP',
    region: 'Tokyo', timezone: 'Asia/Tokyo', lat: 35.6625, lng: 139.485,
    surface: ['turf'], direction: 'left', disciplines: ['gallop'], organiser: 'JRA',
    status: 'active', circumferenceM: 2083, sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  venueId = venue!.id;
  venueVersion = venue!.version;
});

describe('block venues.country change when venue has events or races', () => {
  it('blocks changing country when venue has venue_events (no race_day_stands)', async () => {
    await db.insert(venueEvents).values({
      venueId, year: 1933, onDate: '1933-11-26', kind: 'founding',
      titleEn: 'Opening', titleJa: '開場', titleVi: 'Khai trương',
      summaryEn: 'S', summaryJa: 'S', summaryVi: 'S',
      bodyEn: 'B', bodyJa: 'B', bodyVi: 'B',
      featured: false, sourceUrl: 'https://jra.jp/e1',
    });

    const res = await updateAdminVenue(db, admin, {
      id: venueId, expectedVersion: venueVersion, input: { ...baseInput, country: 'US' },
    });
    expect(res).toEqual({
      ok: false,
      error: {
        code: 'TRANSITION_BLOCKED',
        reasons: [{ code: 'VENUE_COUNTRY_HAS_EVENTS', venueSlug: 'tokyo', fromCountry: 'JP', toCountry: 'US', count: 1 }],
      },
    });
    const [after] = await db.select().from(venues).where(eq(venues.id, venueId));
    expect(after?.country).toBe('JP');
  });

  it('blocks changing country when venue has races (no race_day_stands)', async () => {
    const [day] = await db.insert(raceDays).values({
      slug: 'tokyo-2027-05-30', venueId, onDate: '2027-05-30',
      firstRaceAt: new Date('2027-05-30T01:00:00Z'), status: 'draft', dateStatus: 'confirmed',
    }).returning();
    const [series] = await db.insert(raceSeries).values({
      slug: 'tokyo-yushun', nameEn: 'Tokyo Yushun', nameJa: '日本ダービー',
    }).returning();
    await db.insert(races).values({
      seriesId: series!.id, raceDayId: day!.id, season: 2027,
      dateStatus: 'confirmed', grade: 'G1', discipline: 'gallop',
      obstacle: false, distanceM: 2400, surface: 'turf', sourceGroup: 'jra-graded',
      sourceUrl: 'https://jra.jp/derby',
    });

    const res = await updateAdminVenue(db, admin, {
      id: venueId, expectedVersion: venueVersion, input: { ...baseInput, country: 'US' },
    });
    expect(res).toEqual({
      ok: false,
      error: {
        code: 'TRANSITION_BLOCKED',
        reasons: [{ code: 'VENUE_COUNTRY_HAS_RACES', venueSlug: 'tokyo', fromCountry: 'JP', toCountry: 'US', count: 1 }],
      },
    });
    const [after] = await db.select().from(venues).where(eq(venues.id, venueId));
    expect(after?.country).toBe('JP');
  });
});
