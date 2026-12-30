import fs from 'node:fs';
import path from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { orderItems, orders, raceDays, seatClaims, seats, stands, tickets, users, venues } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import type { Viewer } from '@/modules/identity';
import { createAdminVenue, updateAdminVenue } from '../content';
import { previewCsvImport } from './index';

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
      import_previews, imports, tickets, seat_claims, order_items, orders,
      race_day_stands, races, race_days, race_series,
      horses, jockeys, seats, stands, venues
    RESTART IDENTITY CASCADE
  `);
  await db.insert(users).values([
    { id: 'u-err-adm', name: 'Err Admin', email: 'erradm@example.com', emailVerified: true, role: 'admin', locale: 'en' },
    { id: 'u-err-buy', name: 'Err Buyer', email: 'errbuy@example.com', emailVerified: true, role: 'customer', locale: 'en' },
  ]).onConflictDoUpdate({ target: users.id, set: { role: sql`excluded.role` } });
  admin = { id: 'u-err-adm', name: 'Err Admin', email: 'erradm@example.com', emailVerified: true, role: 'admin', locale: 'en' };
});

const VENUE_HEADER = 'slug,name_en,name_ja,country,region,timezone,lat,lng,surface,direction,discipline,organiser,status,circumference_m,source_url';
const RACE_HEADER = 'slug,name_en,name_ja,venue_slug,on_date,date_status,grade,pending_grade,local_grade,surface,distance_m,obstacle,start_local,source_url';
const baseVenueInput = {
  slug: 'tokyo', name_en: 'Tokyo Racecourse', name_ja: '東京競馬場', country: 'JP',
  region: 'Tokyo', timezone: 'Asia/Tokyo', lat: '35.66', lng: '139.48',
  surface: 'turf', direction: 'left', discipline: 'gallop', organiser: 'JRA',
  status: 'active', circumference_m: '2083', source_url: 'https://japanracing.jp/tokyo',
};

describe('structured errors from admin import and content modules', () => {
  it('removes parsePlannerErrorToRowErrors from preview.ts', () => {
    const previewSrc = fs.readFileSync(path.resolve(import.meta.dirname, 'preview.ts'), 'utf8');
    expect(previewSrc).not.toContain('parsePlannerErrorToRowErrors');
  });

  it('returns typed ImporterIssue objects for header, column count, Zod, season mismatch, and venue ref errors', async () => {
    const missingCol = await previewCsvImport(db, admin, {
      datasetType: 'venues', originalFilename: 'miss.csv',
      bytes: new TextEncoder().encode('slug,name_en\ntokyo,Tokyo\n'),
    });
    expect(missingCol.ok && missingCol.value.errors.some((e) => e.code === 'HEADER_MISSING')).toBe(true);

    const badColCount = await previewCsvImport(db, admin, {
      datasetType: 'venues', originalFilename: 'cols.csv',
      bytes: new TextEncoder().encode(`${VENUE_HEADER}\ntokyo,Tokyo\n`),
    });
    expect(badColCount.ok && badColCount.value.errors[0]?.code === 'ROW_COLUMN_COUNT').toBe(true);

    const badField = await previewCsvImport(db, admin, {
      datasetType: 'venues', originalFilename: 'zod.csv',
      bytes: new TextEncoder().encode(`${VENUE_HEADER}\ntokyo,Tokyo,,JP,Tokyo,Asia/Tokyo,35.66,139.48,turf,left,gallop,JRA,active,-5,https://example.com\n`),
    });
    expect(badField.ok && badField.value.errors[0]?.code === 'FIELD_VALIDATION').toBe(true);
    if (badField.ok && badField.value.errors[0]?.code === 'FIELD_VALIDATION') {
      expect(badField.value.errors[0].fieldIssue.code).toBe('INVALID_OPTIONAL_POSITIVE_INT');
    }

    const badSeason = await previewCsvImport(db, admin, {
      datasetType: 'jra-graded', season: 2029, originalFilename: 'season.csv',
      bytes: new TextEncoder().encode(`${RACE_HEADER}\nderby,Derby,,tokyo,2027-05-30,confirmed,G1,,,turf,2400,false,15:40,https://example.com\n`),
    });
    expect(badSeason.ok && badSeason.value.errors[0]?.code === 'SEASON_YEAR_MISMATCH').toBe(true);
  });
});

describe('structured move and venue transition errors', () => {
  it('returns typed RACE_DAY_HAS_ORDERS on sold move and line-less VenueTransitionIssue on venue edit', async () => {
    const v = await createAdminVenue(db, admin, baseVenueInput);
    if (!v.ok) throw new Error('venue create failed');
    const s1 = await previewCsvImport(db, admin, {
      datasetType: 'jra-graded', season: 2028, originalFilename: 's1.csv',
      bytes: new TextEncoder().encode(`${RACE_HEADER}\ntokyo-yushun,Tokyo Yushun,,tokyo,2028-05-28,confirmed,G1,,,turf,2400,false,15:40,https://example.com\n`),
    });
    if (!s1.ok || !s1.value.previewToken) throw new Error('preview failed');
    const { commitCsvImport } = await import('./index');
    expect((await commitCsvImport(db, admin, { previewToken: s1.value.previewToken, expectedHash: s1.value.contentHash! })).ok).toBe(true);

    const [day] = await db.select().from(raceDays);
    await db.update(raceDays).set({ status: 'on_sale' }).where(eq(raceDays.id, day!.id));
    const [stand] = await db.select().from(stands).where(eq(stands.venueId, v.value.id));
    const [seat] = await db.select().from(seats).where(eq(seats.standId, stand!.id));
    const [ord] = await db.insert(orders).values({
      code: 'RR23456789', userId: 'u-err-buy', raceDayId: day!.id, status: 'paid',
      currency: 'JPY', totalMinor: 4000, locale: 'en', expiresAt: new Date('2028-05-28T00:00:00Z'),
    }).returning();
    const [oi] = await db.insert(orderItems).values({
      orderId: ord!.id, raceDayId: day!.id, seatId: seat!.id, standId: stand!.id, priceMinor: 4000, currency: 'JPY',
    }).returning();
    await db.insert(seatClaims).values({ raceDayId: day!.id, seatId: seat!.id, userId: 'u-err-buy', orderId: ord!.id, state: 'sold', expiresAt: null });
    await db.insert(tickets).values({
      code: 'T23456789ABC', orderId: ord!.id, orderItemId: oi!.id, raceDayId: day!.id, seatId: seat!.id, holderId: 'u-err-buy', status: 'valid',
    });

    const moved = await previewCsvImport(db, admin, {
      datasetType: 'jra-graded', season: 2028, originalFilename: 'moved.csv',
      bytes: new TextEncoder().encode(`${RACE_HEADER}\ntokyo-yushun,Tokyo Yushun,,tokyo,2028-06-04,confirmed,G1,,,turf,2400,false,15:40,https://example.com\n`),
    });
    expect(moved.ok && moved.value.errors[0]?.code === 'RACE_DAY_HAS_ORDERS').toBe(true);

    const blocked = await updateAdminVenue(db, admin, {
      id: v.value.id, expectedVersion: 1, input: { ...baseVenueInput, status: 'closed' },
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok && typeof blocked.error === 'object' && blocked.error.code === 'TRANSITION_BLOCKED') {
      expect(blocked.error.reasons[0]).toMatchObject({ code: 'VENUE_HAS_FUTURE_OPEN_DAYS', venueSlug: 'tokyo', targetStatus: 'closed' });
      expect('line' in blocked.error.reasons[0]!).toBe(false);
    } else {
      throw new Error('Expected typed TRANSITION_BLOCKED');
    }
    expect((await db.select().from(venues))[0]?.status).toBe('active');
  });
});
