import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import {
  horses,
  imports,
  jockeys,
  orderItems,
  orders,
  raceDays,
  seatClaims,
  seats,
  stands,
  tickets,
  users,
  venueEvents,
  venues,
} from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { readCsvWithLines } from './csv';
import { runImport } from './orchestrate';
import { horseRowSchema, jockeyRowSchema, raceRowSchema, venueEventRowSchema, venueRowSchema } from './rows';
import type { LoadedImportData } from './types';

let pgDb: PgTestDb;
let db: Db;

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
      tickets, order_items, seat_claims, orders, race_day_stands, races, race_days, race_series,
      venue_event_horses, venue_events, horse_jockeys, horse_titles, horses, jockeys,
      seats, stands, venues, imports
    RESTART IDENTITY CASCADE
  `);
  await db.execute(sql`DELETE FROM users`);
});

function emptyData(): LoadedImportData {
  return {
    venues: null,
    seasonFiles: [],
    raceSeries: null,
    horses: null,
    horseTitles: null,
    jockeys: null,
    horseJockeys: null,
    venueEventFiles: [],
  };
}

const VENUE_HEADER = 'slug,name_en,name_ja,country,region,timezone,lat,lng,surface,direction,discipline,organiser,status,circumference_m,source_url';
const HORSE_HEADER = 'slug,name,name_ja,country,foaled_year,sex,starts,wins,record_as_of,active,legend,silk_pattern,silk_color_a,silk_color_b,source_url';
const JOCKEY_HEADER = 'slug,name,name_ja,country,note_en,note_ja,note_vi,source_url';
const EVENT_HEADER = 'venue_slug,year,on_date,kind,title_en,title_ja,title_vi,summary_en,summary_ja,summary_vi,body_en,body_ja,body_vi,featured,horse_slugs,source_url';
const RACE_HEADER = 'slug,name_en,name_ja,venue_slug,on_date,date_status,grade,pending_grade,local_grade,surface,distance_m,obstacle,start_local,source_url';

describe('CSV import protection against overwriting admin edits and moving sold races', () => {
  it('blocks CSV overwrite of admin-edited venue, horse, jockey, and event unless overwriteAdminEdits is set', async () => {
    const initial: LoadedImportData = {
      ...emptyData(),
      venues: readCsvWithLines(`${VENUE_HEADER}\ntokyo,Tokyo Racecourse,東京競馬場,JP,Tokyo,Asia/Tokyo,35.66,139.48,turf,left,gallop,JRA,active,2083,https://example.com/v`, venueRowSchema, 'venues.csv'),
      horses: readCsvWithLines(`${HORSE_HEADER}\nhero,Hero,ヒーロー,JP,2020,horse,10,5,2026-01-01,false,true,chevron,#112233,#445566,https://example.com/h`, horseRowSchema, 'horses.csv'),
      jockeys: readCsvWithLines(`${JOCKEY_HEADER}\ntake,Yutaka Take,武豊,JP,Note EN,メモ,Ghi chu,https://example.com/j`, jockeyRowSchema, 'jockeys.csv'),
      venueEventFiles: [{
        file: 'venue-events.csv',
        rows: readCsvWithLines(`${EVENT_HEADER}\ntokyo,1933,1933-11-08,founding,Opened,開場,Khai truong,Sum EN,要約,Tom tat,Body EN,本文,Noi dung,true,hero,https://example.com/e`, venueEventRowSchema, 'venue-events.csv'),
      }],
    };
    expect((await runImport(db, initial, { write: true, allowMissing: false })).ok).toBe(true);

    const adminTime = new Date('2026-12-29T00:00:00Z');
    await db.update(venues).set({ region: 'Fuchu', editedByAdminAt: adminTime }).where(eq(venues.slug, 'tokyo'));
    await db.update(horses).set({ wins: 6, editedByAdminAt: adminTime }).where(eq(horses.slug, 'hero'));
    await db.update(jockeys).set({ noteEn: 'Updated note', editedByAdminAt: adminTime }).where(eq(jockeys.slug, 'take'));
    await db.update(venueEvents).set({ summaryEn: 'Updated summary', editedByAdminAt: adminTime });

    const blocked = await runImport(db, initial, { write: true, allowMissing: false });
    expect(blocked.ok).toBe(false);
    expect(blocked.adminConflicts?.length).toBe(4);
    expect((await db.select().from(venues))[0]?.region).toBe('Fuchu');
    expect((await db.select().from(horses))[0]?.wins).toBe(6);
    expect((await db.select().from(jockeys))[0]?.noteEn).toBe('Updated note');
    expect((await db.select().from(venueEvents))[0]?.summaryEn).toBe('Updated summary');

    // Explicit opt-in override succeeds and clears edited_by_admin_at.
    const forced = await runImport(db, initial, { write: true, allowMissing: false, overwriteAdminEdits: true });
    expect(forced.ok).toBe(true);
    expect((await db.select().from(venues))[0]?.region).toBe('Tokyo');
    expect((await db.select().from(venues))[0]?.editedByAdminAt).toBeNull();
    expect((await db.select().from(horses))[0]?.wins).toBe(5);
    expect((await db.select().from(horses))[0]?.editedByAdminAt).toBeNull();
    expect((await db.select().from(jockeys))[0]?.editedByAdminAt).toBeNull();
    expect((await db.select().from(venueEvents))[0]?.editedByAdminAt).toBeNull();
    expect((await db.select().from(imports)).some((i) => !i.ok)).toBe(true);
  });
});

describe('CSV import retire-missing and race move guards', () => {
  it('blocks retire-missing on admin-added row unless overwriteAdminEdits is set', async () => {
    await db.insert(horses).values({
      slug: 'admin-horse', name: 'Admin Horse', country: 'JP', foaledYear: 2022, sex: 'horse',
      starts: 3, wins: 1, recordAsOf: '2026-12-01', active: true, legend: false,
      silkPattern: 'spot', silkColorA: '#111111', silkColorB: '#eeeeee',
      sourceUrl: 'https://example.com/admin-h', editedByAdminAt: new Date(),
    });
    const otherHorse: LoadedImportData = {
      ...emptyData(),
      horses: readCsvWithLines(`${HORSE_HEADER}\nother,Other,,JP,2021,horse,5,2,2026-01-01,false,false,hoop,#112233,#ddeeff,https://example.com/o`, horseRowSchema, 'horses.csv'),
    };
    const res = await runImport(db, otherHorse, { write: true, allowMissing: false, retireMissing: true, maxRetire: 1 });
    expect(res.ok).toBe(false);
    expect(res.blocked?.some((b) => b.key === 'admin-horse')).toBe(true);
    expect(await db.select().from(horses)).toHaveLength(1);
  });

  it('blocks moving on_date of a race whose race day has sold tickets', async () => {
    const initial: LoadedImportData = {
      ...emptyData(),
      venues: readCsvWithLines(`${VENUE_HEADER}\ntokyo,Tokyo Racecourse,東京競馬場,JP,Tokyo,Asia/Tokyo,35.66,139.48,turf,left,gallop,JRA,active,2083,https://example.com/v`, venueRowSchema, 'venues.csv'),
      seasonFiles: [{
        file: 'seasons/2027/jra-graded.csv',
        season: 2027,
        sourceGroup: 'jra-graded',
        rows: readCsvWithLines(`${RACE_HEADER}\ntokyo-yushun,Tokyo Yushun,東京優駿,tokyo,2027-05-30,confirmed,G1,,,turf,2400,false,15:40,https://example.com/r`, raceRowSchema, 'seasons/2027/jra-graded.csv'),
      }],
    };
    expect((await runImport(db, initial, { write: true, allowMissing: false })).ok).toBe(true);

    const [day] = await db.select().from(raceDays);
    const [stand] = await db.select().from(stands).where(eq(stands.venueId, day!.venueId));
    const [seat] = await db.select().from(seats).where(eq(seats.standId, stand!.id));
    await db.insert(users).values({ id: 'u-buyer', name: 'Buyer', email: 'b@example.com', emailVerified: true });
    const [ord] = await db.insert(orders).values({
      code: 'RR23456789', userId: 'u-buyer', raceDayId: day!.id, status: 'paid',
      currency: 'JPY', totalMinor: 4000, locale: 'ja', expiresAt: new Date('2027-05-30T00:00:00Z'),
    }).returning();
    const [oi] = await db.insert(orderItems).values({
      orderId: ord!.id, raceDayId: day!.id, seatId: seat!.id, standId: stand!.id, priceMinor: 4000, currency: 'JPY',
    }).returning();
    await db.insert(seatClaims).values({
      raceDayId: day!.id, seatId: seat!.id, userId: 'u-buyer', orderId: ord!.id, state: 'sold', expiresAt: null,
    });
    await db.insert(tickets).values({
      code: 'T23456789ABC', orderId: ord!.id, orderItemId: oi!.id, raceDayId: day!.id, seatId: seat!.id, holderId: 'u-buyer', status: 'valid',
    });

    const moved: LoadedImportData = {
      ...emptyData(),
      seasonFiles: [{
        file: 'seasons/2027/jra-graded.csv',
        season: 2027,
        sourceGroup: 'jra-graded',
        rows: readCsvWithLines(`${RACE_HEADER}\ntokyo-yushun,Tokyo Yushun,東京優駿,tokyo,2027-06-06,confirmed,G1,,,turf,2400,false,15:40,https://example.com/r`, raceRowSchema, 'seasons/2027/jra-graded.csv'),
      }],
    };
    await expect(runImport(db, moved, { write: true, allowMissing: false })).rejects.toThrow(/đã có vé|đơn|ticket|order/i);
    const [stillDay] = await db.select().from(raceDays).where(eq(raceDays.id, day!.id));
    expect(stillDay?.onDate).toBe('2027-05-30');
  });
});
