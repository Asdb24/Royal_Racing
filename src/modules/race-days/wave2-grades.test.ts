import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays, raceDayStands, raceSeries, races } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { importAll } from '@/importer/plan';
import { VENUES_HEADER, writeFixtureFile } from '@/importer/test-fixtures';
import { getVenue } from '@/modules/catalog';
import {
  getRaceDay,
  listFeaturedRaceDays,
  listRaces,
  parseSeasonFilters,
  projectSeason,
} from './index';

const LOCAL_RACES_HEADER =
  'slug,name_en,name_ja,venue_slug,on_date,date_status,grade,pending_grade,local_grade,surface,distance_m,obstacle,start_local,source_url';

function seedGradeFixtures(dir: string): void {
  writeFixtureFile(
    dir,
    'venues.csv',
    [
      VENUES_HEADER,
      'tokyo,Tokyo Racecourse,東京競馬場,JP,Tokyo,Asia/Tokyo,35.6625,139.485,dirt;turf,left,gallop,JRA,active,2083,https://japanracing.jp/tokyo',
      'obihiro,Obihiro Racecourse,帯広競馬場,JP,Hokkaido,Asia/Tokyo,42.922,143.164,dirt,straight,banei,NAR,active,200,https://www.banei-keiba.or.jp',
      'meadowlands,Meadowlands Racetrack,メドウランズ競馬場,US,New Jersey,America/New_York,40.8175,-74.0725,dirt;turf,left,gallop;harness,US,active,1609,https://playmeadowlands.com',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    dir,
    'seasons/2027/jra-graded.csv',
    [
      'slug,name_en,name_ja,venue_slug,on_date,date_status,grade,pending_grade,surface,distance_m,obstacle,start_local,source_url',
      'r-g3,Race G3,G3レース,tokyo,2027-05-30,confirmed,G3,,turf,1600,false,14:00,https://jra.jp/g3',
      'r-g1,Race G1,G1レース,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/g1',
      'r-g2,Race G2,G2レース,tokyo,2027-05-30,confirmed,G2,,turf,2000,false,15:00,https://jra.jp/g2',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    dir,
    'seasons/2027/jra-listed.csv',
    [
      'slug,name_en,name_ja,venue_slug,on_date,date_status,grade,pending_grade,surface,distance_m,obstacle,start_local,source_url',
      'r-l,Race L,Lレース,tokyo,2027-05-30,confirmed,L,,turf,1800,false,14:30,https://jra.jp/l',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    dir,
    'seasons/2027/nar-dirt.csv',
    [
      LOCAL_RACES_HEADER,
      'r-null-a,Race Null A,無格A,tokyo,2027-05-30,confirmed,,,重賞,dirt,1400,false,13:00,https://jra.jp/na',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    dir,
    'seasons/2027/banei.csv',
    [
      LOCAL_RACES_HEADER,
      'banei-kinen,Banei Kinen,ばんえい記念,obihiro,2027-03-21,confirmed,,,BG1,dirt,200,false,,https://www.banei-keiba.or.jp',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    dir,
    'seasons/2027/us-harness.csv',
    [
      LOCAL_RACES_HEADER,
      'meadowlands-pace,Meadowlands Pace,,meadowlands,2027-07-10,tentative,,,,dirt,1609,false,,https://playmeadowlands.com',
    ].join('\n') + '\n',
  );
}

let db: Db;
let dir: string;

beforeEach(async () => {
  db = await createTestDb();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-w2-grades-'));
  seedGradeFixtures(dir);
  const rep = await importAll(db, dir, { write: true });
  expect(rep.ok).toBe(true);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('parseSeasonFilters ungraded grade and discipline options', () => {
  it('accepts ungraded and discipline values case-insensitively and ignores unknown values', () => {
    expect(parseSeasonFilters({ grade: 'ungraded' }).grade).toBe('ungraded');
    expect(parseSeasonFilters({ grade: ' UNGRADED ' }).grade).toBe('ungraded');
    expect(parseSeasonFilters({ grade: ['ungraded', 'G1'] }).grade).toBe('ungraded');
    expect(parseSeasonFilters({ grade: 'G9' }).grade).toBeUndefined();
    expect(parseSeasonFilters({ grade: 'none' }).grade).toBeUndefined();
    expect(parseSeasonFilters({ discipline: 'banei' }).discipline).toBe('banei');
    expect(parseSeasonFilters({ discipline: ' HARNESS ' }).discipline).toBe('harness');
    expect(parseSeasonFilters({ discipline: 'flying' }).discipline).toBeUndefined();
    expect(parseSeasonFilters({ discipline: 'constructor' }).discipline).toBeUndefined();
    expect(parseSeasonFilters({ discipline: '__proto__' }).discipline).toBeUndefined();
    expect(parseSeasonFilters({ discipline: 'harness\u0000' }).discipline).toBeUndefined();
  });
});

describe('nullable grade ordering and filtering', () => {
  const now = new Date('2027-01-01T00:00:00Z');

  it('names the headline race of a racecourse whose races carry no G or L grade', async () => {
    const obihiro = await getVenue(db, 'obihiro', { now });
    expect(obihiro?.upcomingRaceDays[0]?.headlineRace).toMatchObject({ nameEn: 'Banei Kinen', grade: null, localGrade: 'BG1' });
    const meadowlands = await getVenue(db, 'meadowlands', { now });
    expect(meadowlands?.upcomingRaceDays[0]?.headlineRace).toMatchObject({ nameEn: 'Meadowlands Pace', grade: null, localGrade: null });
    const tokyo = await getVenue(db, 'tokyo', { now });
    expect(tokyo?.upcomingRaceDays[0]?.headlineRace).toMatchObject({ nameEn: 'Race G1', grade: 'G1' });
  });

  it('includes null-grade races by default, filters ungraded and discipline, and excludes nulls for L', async () => {
    const all = await listRaces(db, { page: 1 }, { now });
    expect(all.total).toBe(7);

    const tokyoAll = await listRaces(db, { month: 5, page: 1 }, { now });
    expect(tokyoAll.items.map((r) => r.slug)).toEqual(['r-g1', 'r-g2', 'r-g3', 'r-l', 'r-null-a']);
    expect(tokyoAll.items[4]).toMatchObject({ grade: null, localGrade: '重賞', discipline: 'gallop' });

    const ungraded = await listRaces(db, { grade: 'ungraded', page: 1 }, { now });
    expect(ungraded.items.map((r) => r.slug).sort()).toEqual(['banei-kinen', 'meadowlands-pace', 'r-null-a']);

    const banei = await listRaces(db, { discipline: 'banei', page: 1 }, { now });
    expect(banei.items.map((r) => r.slug)).toEqual(['banei-kinen']);

    const harness = await listRaces(db, { discipline: 'harness', page: 1 }, { now });
    expect(harness.items.map((r) => r.slug)).toEqual(['meadowlands-pace']);

    const listedOnly = await listRaces(db, { grade: 'L', page: 1 }, { now });
    expect(listedOnly.items.map((r) => r.slug)).toEqual(['r-l']);
  });

  it('orders getRaceDay races G1 < G2 < G3 < L < null and exposes localGrade and discipline', async () => {
    const day = await getRaceDay(db, 'tokyo-2027-05-30');
    expect(day?.races.map((r) => r.slug)).toEqual(['r-g1', 'r-g2', 'r-g3', 'r-l', 'r-null-a']);
    expect(day?.races[4]).toMatchObject({ grade: null, localGrade: '重賞', discipline: 'gallop' });

    const baneiDay = await getRaceDay(db, 'obihiro-2027-03-21');
    expect(baneiDay?.races[0]).toMatchObject({ grade: null, localGrade: 'BG1', discipline: 'banei' });
  });

  it('handles listFeaturedRaceDays cleanly when null-grade races are present', async () => {
    const featured = await listFeaturedRaceDays(db, { now });
    expect(featured).toEqual([]);
  });
});

describe('projectSeason with null grade, localGrade, and discipline', () => {
  it('preserves null grade, localGrade, discipline, and stand prices for banei and harness', async () => {
    const res = await projectSeason(db, 2027, 2028);
    expect(res.created).toBe(7);

    const rows = await db
      .select({
        slug: raceSeries.slug,
        grade: races.grade,
        localGrade: races.localGrade,
        discipline: races.discipline,
        raceDayId: raceDays.id,
      })
      .from(races)
      .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
      .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
      .where(eq(races.season, 2028));

    const bySlug = new Map(rows.map((r) => [r.slug, r]));
    expect(bySlug.get('banei-kinen')).toMatchObject({ grade: null, localGrade: 'BG1', discipline: 'banei' });
    expect(bySlug.get('meadowlands-pace')).toMatchObject({ grade: null, localGrade: null, discipline: 'harness' });
    expect(bySlug.get('r-null-a')).toMatchObject({ grade: null, localGrade: '重賞', discipline: 'gallop' });

    const obihiroStands = await db
      .select()
      .from(raceDayStands)
      .where(eq(raceDayStands.raceDayId, bySlug.get('banei-kinen')!.raceDayId));
    expect(obihiroStands).toHaveLength(4);
    expect(obihiroStands.every((s) => s.currency === 'JPY' && s.priceMinor > 0)).toBe(true);

    const mStands = await db
      .select()
      .from(raceDayStands)
      .where(eq(raceDayStands.raceDayId, bySlug.get('meadowlands-pace')!.raceDayId));
    expect(mStands).toHaveLength(4);
    expect(mStands.every((s) => s.currency === 'USD' && s.priceMinor > 0)).toBe(true);
  });
});
