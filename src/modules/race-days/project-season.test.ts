import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { and, eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays, raceDayStands, raceSeries, races, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { importAll } from '@/importer/plan';
import { sameIsoWeekday } from './iso-week';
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

describe('sameIsoWeekday', () => {
  it('maps dates to the same ISO week and weekday', () => {
    expect(sameIsoWeekday('2027-05-01', 2028)).toBe('2028-04-29');
    expect(sameIsoWeekday('2027-12-26', 2028)).toBe('2028-12-24');
  });

  it('clamps ISO week 53 to week 52 when target year has 52 ISO weeks', () => {
    // 2026-12-31 is Thursday in ISO week 53 of 2026; 2027 has 52 ISO weeks
    expect(sameIsoWeekday('2026-12-31', 2027)).toBe('2027-12-30');
  });
});

describe('projectSeason', () => {
  let db: Db;
  let dir: string;

  beforeEach(async () => {
    db = await createTestDb();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-project-'));
    writeFile(
      dir,
      'venues.csv',
      [
        VENUES_HEADER,
        'nakayama,Nakayama Racecourse,中山競馬場,JP,Chiba,Asia/Tokyo,35.72556,139.9625,dirt;turf,right,gallop,JRA,active,1840,https://japanracing.jp/nakayama',
        'churchill-downs,Churchill Downs,,US,Kentucky,America/Kentucky/Louisville,38.20294,-85.77003,dirt;turf,left,gallop,US,active,1609,https://www.kentuckyderby.com',
      ].join('\n') + '\n',
    );
    writeFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'arima-kinen,Arima Kinen,有馬記念,nakayama,2027-12-26,confirmed,G1,,turf,2500,false,15:40,https://jra.jp/2027',
      ].join('\n') + '\n',
    );
    writeFile(
      dir,
      'seasons/2027/us-graded.csv',
      [
        RACES_HEADER,
        'kentucky-derby,Kentucky Derby,,churchill-downs,2027-05-01,confirmed,G1,,dirt,2012,false,18:57,https://www.kentuckyderby.com/tickets/2027/',
      ].join('\n') + '\n',
    );
    await importAll(db, dir, { write: true });
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('creates next season as tentative with same ISO weekday and copied stand prices', async () => {
    const result = await projectSeason(db, 2027, 2028);
    expect(result.created).toBe(2);

    const arima = await findRace(db, 'arima-kinen', 2028);
    expect(arima).toMatchObject({
      onDate: '2028-12-24',
      dateStatus: 'tentative',
      timeEstimated: true,
    });
    expect(arima?.startsAt?.toISOString()).toBe('2028-12-24T06:40:00.000Z');

    const derby = await findRace(db, 'kentucky-derby', 2028);
    expect(derby).toMatchObject({
      onDate: '2028-04-29',
      dateStatus: 'tentative',
    });
    expect(derby?.startsAt?.toISOString()).toBe('2028-04-29T22:57:00.000Z');

    const srcArima = await findRace(db, 'arima-kinen', 2027);
    const srcPrices = await db
      .select({ priceMinor: raceDayStands.priceMinor, currency: raceDayStands.currency })
      .from(raceDayStands)
      .where(eq(raceDayStands.raceDayId, srcArima!.raceDayId));
    const dstPrices = await db
      .select({ priceMinor: raceDayStands.priceMinor, currency: raceDayStands.currency })
      .from(raceDayStands)
      .where(eq(raceDayStands.raceDayId, arima!.raceDayId));
    expect(dstPrices).toHaveLength(srcPrices.length);
    expect(dstPrices.map((p) => p.priceMinor).sort()).toEqual(
      srcPrices.map((p) => p.priceMinor).sort(),
    );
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
    expect(res.created).toBe(1); // only kentucky-derby created
    expect(await findRace(db, 'arima-kinen', 2028)).toMatchObject({
      onDate: '2028-12-31',
      dateStatus: 'confirmed',
    });
  });

  it('moves projected race and deletes empty tentative race day when official CSV arrives', async () => {
    await projectSeason(db, 2027, 2028);
    expect(await findRace(db, 'arima-kinen', 2028)).toMatchObject({
      onDate: '2028-12-24',
      dateStatus: 'tentative',
    });

    writeFile(
      dir,
      'seasons/2028/jra-graded.csv',
      [
        RACES_HEADER,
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
    const oldVenues = await db.select().from(venues);
    expect(oldVenues.length).toBe(2);
  });
});
