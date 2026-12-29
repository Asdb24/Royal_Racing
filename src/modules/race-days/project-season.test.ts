import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { and, eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays, raceDayStands, raceSeries, races, settings, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { importAll } from '@/importer/plan';
import { projectSeason } from './project-season';

const VENUES_HEADER =
  'slug,name_en,name_ja,country,region,timezone,lat,lng,surface,direction,discipline,organiser,status,circumference_m,source_url';
const RACES_HEADER =
  'slug,name_en,name_ja,venue_slug,on_date,date_status,grade,pending_grade,surface,distance_m,obstacle,start_local,source_url';

function writeFile(root: string, rel: string, content: string): void {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}

async function findRace(db: Db, slug: string, season: number) {
  const [row] = await db
    .select({
      slug: raceSeries.slug,
      season: races.season,
      onDate: raceDays.onDate,
      dateStatus: raceDays.dateStatus,
      raceDateStatus: races.dateStatus,
      startsAt: races.startsAt,
      raceDayId: raceDays.id,
      firstRaceAt: raceDays.firstRaceAt,
      timeEstimated: raceDays.timeEstimated,
    })
    .from(races)
    .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
    .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
    .where(and(eq(raceSeries.slug, slug), eq(races.season, season)));
  return row;
}

async function emptyRaceDays(db: Db): Promise<number> {
  const res = await db.execute(sql`
    SELECT rd.id
    FROM race_days rd
    LEFT JOIN races r ON r.race_day_id = rd.id
    WHERE r.id IS NULL
  `);
  return (res as unknown as { rows: unknown[] }).rows.length;
}

function seedBaseFixtures(dir: string): void {
  writeFile(
    dir,
    'venues.csv',
    [
      VENUES_HEADER,
      'tokyo,Tokyo Racecourse,東京競馬場,JP,Tokyo,Asia/Tokyo,35.6625,139.485,dirt;turf,left,gallop,JRA,active,2083,https://japanracing.jp/tokyo',
      'nakayama,Nakayama Racecourse,中山競馬場,JP,Chiba,Asia/Tokyo,35.72556,139.9625,dirt;turf,right,gallop,JRA,active,1840,https://japanracing.jp/nakayama',
      'churchill-downs,Churchill Downs,,US,Kentucky,America/Kentucky/Louisville,38.20294,-85.77003,dirt;turf,left,gallop,US,active,1609,https://www.kentuckyderby.com',
      'santa-anita,Santa Anita Park,,US,California,America/Los_Angeles,34.1397,-118.0439,dirt;turf,left,gallop,US,active,1609,https://www.santaanita.com',
    ].join('\n') + '\n',
  );
  writeFile(
    dir,
    'seasons/2027/jra-graded.csv',
    [
      RACES_HEADER,
      'tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/2027',
      'arima-kinen,Arima Kinen,有馬記念,nakayama,2027-12-26,confirmed,G1,,turf,2500,false,15:40,https://jra.jp/2027',
    ].join('\n') + '\n',
  );
  writeFile(
    dir,
    'seasons/2027/us-graded.csv',
    [
      RACES_HEADER,
      'kentucky-oaks,Kentucky Oaks,,churchill-downs,2027-04-30,confirmed,G1,,dirt,1811,false,17:51,https://www.kentuckyderby.com/tickets/2027/',
      'la-troienne-stakes,La Troienne Stakes,,churchill-downs,2027-04-30,confirmed,G1,,dirt,1710,false,15:00,https://www.kentuckyderby.com/tickets/2027/',
      'kentucky-derby,Kentucky Derby,,churchill-downs,2027-05-01,confirmed,G1,,dirt,2012,false,18:57,https://www.kentuckyderby.com/tickets/2027/',
      'turf-classic-stakes,Turf Classic Stakes,,churchill-downs,2027-05-01,confirmed,G1,,turf,1811,false,17:20,https://www.kentuckyderby.com/tickets/2027/',
    ].join('\n') + '\n',
  );
  writeFile(
    dir,
    'race-series.csv',
    [
      'slug,featured_rank,date_rule,anchor_slug,source_url',
      'kentucky-derby,1,first-sat-may,,https://www.kentuckyderby.com/tickets/2027/',
      'kentucky-oaks,,day-before-first-sat-may,,https://www.kentuckyderby.com/tickets/2027/',
      'tokyo-yushun,2,,,https://jra.jp/2027',
      'arima-kinen,4,,,https://jra.jp/2027',
    ].join('\n') + '\n',
  );
}

let db: Db;
let dir: string;

beforeEach(async () => {
  db = await createTestDb();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-project-'));
  seedBaseFixtures(dir);
  await importAll(db, dir, { write: true });
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('projectSeason 2027 -> 2028', () => {
  it('projects Derby, Oaks, co-located races, Tokyo Yushun, and Arima Kinen with copied prices', async () => {
    const result = await projectSeason(db, 2027, 2028);
    expect(result.created).toBe(6);

    const arima = await findRace(db, 'arima-kinen', 2028);
    expect(arima).toMatchObject({ onDate: '2028-12-24', dateStatus: 'tentative', timeEstimated: true });
    expect(arima?.startsAt?.toISOString()).toBe('2028-12-24T06:40:00.000Z');
    expect(await findRace(db, 'tokyo-yushun', 2028)).toMatchObject({ onDate: '2028-05-28', dateStatus: 'tentative' });

    const derby = await findRace(db, 'kentucky-derby', 2028);
    expect(derby).toMatchObject({ onDate: '2028-05-06', dateStatus: 'tentative' });
    expect(derby?.startsAt?.toISOString()).toBe('2028-05-06T22:57:00.000Z');
    expect(await findRace(db, 'turf-classic-stakes', 2028)).toMatchObject({ onDate: '2028-05-06' });
    expect(await findRace(db, 'kentucky-oaks', 2028)).toMatchObject({ onDate: '2028-05-05' });
    expect(await findRace(db, 'la-troienne-stakes', 2028)).toMatchObject({ onDate: '2028-05-05' });

    const srcArima = await findRace(db, 'arima-kinen', 2027);
    const srcPrices = await db.select({ priceMinor: raceDayStands.priceMinor }).from(raceDayStands).where(eq(raceDayStands.raceDayId, srcArima!.raceDayId));
    const dstPrices = await db.select({ priceMinor: raceDayStands.priceMinor }).from(raceDayStands).where(eq(raceDayStands.raceDayId, arima!.raceDayId));
    expect(dstPrices.map((p) => p.priceMinor).sort()).toEqual(srcPrices.map((p) => p.priceMinor).sort());
  });

  it('gives new race days the refund policy that the administrator set', async () => {
    const refundPolicy = { fullBeforeHours: 72, partialBeforeHours: 24, partialBps: 7500 };
    await db.insert(settings).values({ key: 'refund_policy', value: refundPolicy })
      .onConflictDoUpdate({ target: settings.key, set: { value: refundPolicy } });
    await projectSeason(db, 2027, 2028);
    const projected = await db.select({ refundPolicy: raceDays.refundPolicy }).from(raceDays).where(sql`${raceDays.onDate} >= '2028-01-01'`);
    expect(projected.length).toBeGreaterThan(0);
    for (const day of projected) expect(day.refundPolicy).toEqual(refundPolicy);
  });

  it('does not duplicate rows when run a second time', async () => {
    await projectSeason(db, 2027, 2028);
    const second = await projectSeason(db, 2027, 2028);
    expect(second.created).toBe(0);
  });

  it('does not overwrite official confirmed data already imported', async () => {
    writeFile(
      dir,
      'seasons/2028/jra-graded.csv',
      [
        RACES_HEADER,
        'arima-kinen,Arima Kinen,有馬記念,nakayama,2028-12-31,confirmed,G1,,turf,2500,false,15:40,https://jra.jp/2028',
      ].join('\n') + '\n',
    );
    await importAll(db, dir, { write: true });

    const res = await projectSeason(db, 2027, 2028);
    expect(res.created).toBe(5);
    expect(await findRace(db, 'arima-kinen', 2028)).toMatchObject({
      onDate: '2028-12-31',
      dateStatus: 'confirmed',
    });
  });
});

describe('projectSeason co-located anchor and official arrival', () => {
  it('keeps co-located Derby-day races on Derby date even if Derby is already imported', async () => {
    writeFile(
      dir,
      'seasons/2028/us-graded.csv',
      [
        RACES_HEADER,
        'kentucky-derby,Kentucky Derby,,churchill-downs,2028-05-06,confirmed,G1,,dirt,2012,false,18:57,https://www.kentuckyderby.com/tickets/2028/',
      ].join('\n') + '\n',
    );
    await importAll(db, dir, { write: true });

    await projectSeason(db, 2027, 2028);
    expect(await findRace(db, 'turf-classic-stakes', 2028)).toMatchObject({
      onDate: '2028-05-06',
      raceDateStatus: 'tentative',
      dateStatus: 'confirmed',
    });
  });

  it('moves projected race and deletes empty tentative race day when official CSV arrives', async () => {
    await projectSeason(db, 2027, 2028);
    writeFile(
      dir,
      'seasons/2028/jra-graded.csv',
      [
        RACES_HEADER,
        'tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2028-05-28,tentative,G1,,turf,2400,false,15:40,https://jra.jp/2028',
        'arima-kinen,Arima Kinen,有馬記念,nakayama,2028-12-31,confirmed,G1,,turf,2500,false,15:40,https://jra.jp/2028',
      ].join('\n') + '\n',
    );
    const report = await importAll(db, dir, { write: true });
    expect(report.ok).toBe(true);
    expect(await findRace(db, 'arima-kinen', 2028)).toMatchObject({
      onDate: '2028-12-31',
      dateStatus: 'confirmed',
    });
    expect(await emptyRaceDays(db)).toBe(0);
    expect((await db.select().from(venues)).length).toBe(4);
  });
});

describe('projectSeason 2026 -> 2027', () => {
  it('uses +364 days and shifts US December 25 to December 26', async () => {
    writeFile(
      dir,
      'seasons/2026/jra-listed.csv',
      [
        RACES_HEADER,
        'october-stakes,October Stakes,オクトーバーステークス,tokyo,2026-10-12,confirmed,L,,turf,2000,false,,https://jra.jp/2026',
        'dec-jp-race,Dec JP Race,年末特別,nakayama,2026-12-26,confirmed,L,,turf,2000,false,,https://jra.jp/2026',
      ].join('\n') + '\n',
    );
    writeFile(
      dir,
      'seasons/2026/us-graded.csv',
      [
        RACES_HEADER,
        'malibu-stakes,Malibu Stakes,,santa-anita,2026-12-26,confirmed,G1,,dirt,1408,false,16:00,https://www.santaanita.com',
      ].join('\n') + '\n',
    );
    await importAll(db, dir, { write: true });

    const res = await projectSeason(db, 2026, 2027);
    expect(res.created).toBe(3);
    expect(await findRace(db, 'october-stakes', 2027)).toMatchObject({ onDate: '2027-10-11' });
    expect(await findRace(db, 'dec-jp-race', 2027)).toMatchObject({ onDate: '2027-12-25' });
    expect(await findRace(db, 'malibu-stakes', 2027)).toMatchObject({ onDate: '2027-12-26' });
  });
});
