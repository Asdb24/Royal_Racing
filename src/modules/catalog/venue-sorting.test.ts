import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import type { Db } from '@/db/client';
import { raceDays, raceDayStands, races, raceSeries, stands, venues } from '@/db/schema';
import { createTestDbWithClient } from '@/db/testing';
import { importAll } from '@/importer/plan';
import { getVenue, listVenues } from './index';

function writeFile(root: string, rel: string, content: string): void {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}

function seedVenues(dir: string): void {
  writeFile(
    dir,
    'venues.csv',
    [
      'slug,name_en,name_ja,country,region,timezone,lat,lng,surface,direction,discipline,organiser,status,circumference_m,source_url',
      'alpha-closed,Alpha Closed,,US,Florida,America/New_York,25.8,-80.3,dirt,left,gallop,US,closed,1609,https://example.com/ac',
      'beta-suspended,Beta Suspended,,US,Ohio,America/New_York,40.0,-83.0,dirt,left,gallop,US,suspended,1609,https://example.com/bs',
      'gamma-seasonal,Gamma Seasonal,,US,California,America/Los_Angeles,33.0,-117.0,turf,left,gallop,US,seasonal,1609,https://example.com/gs',
      'delta-active-none,Delta Active No Upcoming,,US,Texas,America/Chicago,30.0,-97.0,dirt,left,gallop,US,active,1609,https://example.com/da',
      'zeta-active-soon,Zeta Active Soon,ゼタ競馬場,JP,Tokyo,Asia/Tokyo,35.6,139.5,turf,left,gallop,JRA,active,2000,https://example.com/zs',
      'epsilon-active-later,Epsilon Active Later,イプシロン競馬場,JP,Kyoto,Asia/Tokyo,34.9,135.7,turf,right,gallop,JRA,active,1894,https://example.com/el',
      'aaa-active-same-date,AAA Active Same Date,AAA競馬場,JP,Osaka,Asia/Tokyo,34.7,135.5,dirt,right,gallop,NAR,active,1400,https://example.com/aa',
      'seasonal-with-date,Seasonal With Date,,US,Maine,America/New_York,44.0,-70.0,dirt,left,gallop,US,seasonal,800,https://example.com/sw',
    ].join('\n') + '\n',
  );
  writeFile(
    dir,
    'seasons/2027/jra-graded.csv',
    [
      'slug,name_en,name_ja,venue_slug,on_date,date_status,grade,pending_grade,surface,distance_m,obstacle,start_local,source_url',
      'race-zeta-1,Zeta Cup,ゼタ杯,zeta-active-soon,2027-04-10,confirmed,G2,,turf,2000,false,,https://jra.jp/2027',
      'race-aaa-1,AAA Sprint,AAAスプリント,aaa-active-same-date,2027-04-10,confirmed,G3,,dirt,1200,false,,https://jra.jp/2027',
      'race-eps-1,Epsilon Feature,イプシロン特別,epsilon-active-later,2027-05-01,confirmed,L,,turf,1600,false,,https://jra.jp/2027',
      'race-eps-2,Epsilon Crown,イプシロン冠,epsilon-active-later,2027-05-01,confirmed,G1,,turf,2400,false,,https://jra.jp/2027',
      'race-eps-3,Epsilon Mile,イプシロンマイル,epsilon-active-later,2027-05-01,confirmed,G3,,turf,1600,false,,https://jra.jp/2027',
      'race-seas-1,Seasonal Cup,,seasonal-with-date,2027-03-01,tentative,G3,,dirt,1600,false,,https://jra.jp/2027',
    ].join('\n') + '\n',
  );
}

let db: Db;
let client: PGlite;
let dir: string;

beforeEach(async () => {
  const setup = await createTestDbWithClient();
  db = setup.db;
  client = setup.client;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-venue-sort-'));
  seedVenues(dir);
  const report = await importAll(db, dir, { write: true });
  expect(report.ok).toBe(true);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('venue default and name sorting (item 1)', () => {
  it('sorts active+upcoming (nearest first), active, seasonal, suspended, closed in 1 SQL query', async () => {
    const now = new Date('2027-02-01T00:00:00Z');
    const spy = vi.spyOn(client, 'query');
    const rows = await listVenues(db, { now });
    expect(spy.mock.calls.length).toBe(1);
    spy.mockRestore();

    expect(rows.map((r) => r.slug)).toEqual([
      'aaa-active-same-date',
      'zeta-active-soon',
      'epsilon-active-later',
      'delta-active-none',
      'gamma-seasonal',
      'seasonal-with-date',
      'beta-suspended',
      'alpha-closed',
    ]);

    expect(rows[0]?.nextRaceDate).toBe('2027-04-10');
    expect(rows[0]?.raceCount).toBe(1);
    expect(rows[2]?.nextRaceDate).toBe('2027-05-01');
    expect(rows[2]?.raceCount).toBe(3);
    expect(rows[3]?.nextRaceDate).toBeNull();
    expect(rows[7]?.nextRaceDate).toBeNull();
  });

  it('supports alphabetical sort by name with stable slug tie-break', async () => {
    const now = new Date('2027-02-01T00:00:00Z');
    const rows = await listVenues(db, { sort: 'name', now });
    expect(rows.map((r) => r.slug)).toEqual([
      'aaa-active-same-date',
      'alpha-closed',
      'beta-suspended',
      'delta-active-none',
      'epsilon-active-later',
      'gamma-seasonal',
      'seasonal-with-date',
      'zeta-active-soon',
    ]);

    await db.update(venues).set({ region: 'Updated' }).where(eq(venues.slug, 'alpha-closed'));
    const afterUpdate = await listVenues(db, { sort: 'name', now });
    expect(afterUpdate.map((r) => r.slug)).toEqual(rows.map((r) => r.slug));
  });
});

async function seedExtraUpcomingDays(venueId: number): Promise<void> {
  const extraDates = [
    '2027-05-08',
    '2027-05-15',
    '2027-05-22',
    '2027-05-29',
    '2027-06-05',
    '2027-06-12',
    '2027-06-19',
  ];
  for (let i = 0; i < extraDates.length; i += 1) {
    const onDate = extraDates[i]!;
    const [insertedDay] = await db
      .insert(raceDays)
      .values({
        slug: `epsilon-active-later-${onDate}`,
        venueId,
        onDate,
        firstRaceAt: new Date(`${onDate}T06:00:00Z`),
        timeEstimated: true,
        status: i === 6 ? 'cancelled' : 'on_sale',
        dateStatus: i === 0 ? 'tentative' : 'confirmed',
      })
      .returning();
    const [insertedSeries] = await db
      .insert(raceSeries)
      .values({ slug: `eps-extra-${i}`, nameEn: `Extra Race ${i}`, nameJa: `追加${i}` })
      .returning();
    await db.insert(races).values({
      seriesId: insertedSeries!.id,
      raceDayId: insertedDay!.id,
      season: 2027,
      dateStatus: 'confirmed',
      grade: 'G3',
      obstacle: false,
      distanceM: 1800,
      surface: 'turf',
      sourceGroup: 'jra-graded',
      sourceUrl: 'https://jra.jp/2027',
    });
  }
}

describe('enriched upcoming race days in getVenue (item 2)', () => {
  it('returns headline race, total race count, min price and currency without N+1 queries', async () => {
    const [eps] = await db.select().from(venues).where(eq(venues.slug, 'epsilon-active-later'));
    const [epsDay] = await db
      .select()
      .from(raceDays)
      .where(eq(raceDays.slug, 'epsilon-active-later-2027-05-01'));
    const epsStands = await db.select().from(stands).where(eq(stands.venueId, eps!.id));

    await db.delete(raceDayStands).where(eq(raceDayStands.raceDayId, epsDay!.id));
    await db.insert(raceDayStands).values([
      { venueId: eps!.id, raceDayId: epsDay!.id, standId: epsStands[0]!.id, priceMinor: 4000, currency: 'JPY' },
      { venueId: eps!.id, raceDayId: epsDay!.id, standId: epsStands[1]!.id, priceMinor: 2000, currency: 'JPY' },
    ]);

    await seedExtraUpcomingDays(eps!.id);

    const spy = vi.spyOn(client, 'query');
    const detail = await getVenue(db, 'epsilon-active-later', {
      now: new Date('2027-02-01T00:00:00Z'),
    });
    const queryCount = spy.mock.calls.length;
    spy.mockRestore();

    expect(queryCount).toBeLessThanOrEqual(5);
    expect(detail?.upcomingRaceDays).toHaveLength(8);

    const first = detail!.upcomingRaceDays[0]!;
    expect(first.onDate).toBe('2027-05-01');
    expect(first.raceCount).toBe(3);
    expect(first.headlineRace).toEqual({
      seriesId: expect.any(Number),
      nameEn: 'Epsilon Crown',
      nameJa: 'イプシロン冠',
      grade: 'G1',
      localGrade: null,
      obstacle: false,
      pendingGrade: null,
    });
    expect(first.minPriceMinor).toBe(2000);
    expect(first.currency).toBe('JPY');

    expect(detail!.upcomingRaceDays[1]!.dateStatus).toBe('tentative');
    expect(detail!.upcomingRaceDays[7]!.status).toBe('cancelled');
  });
});
