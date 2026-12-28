import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays, raceSeries, races } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { importAll } from '@/importer/plan';
import { RACES_HEADER, VENUES_HEADER, writeFixtureFile } from '@/importer/test-fixtures';
import { projectRaceDate, projectSeason } from './index';

let db: Db;
let dir: string;

beforeEach(async () => {
  db = await createTestDb();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-projfix-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

async function findRace(slug: string, season: number) {
  const [row] = await db
    .select({
      slug: raceSeries.slug,
      onDate: raceDays.onDate,
      dateStatus: raceDays.dateStatus,
      firstRaceAt: raceDays.firstRaceAt,
      timeEstimated: raceDays.timeEstimated,
      startsAt: races.startsAt,
    })
    .from(races)
    .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
    .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
    .where(and(eq(raceSeries.slug, slug), eq(races.season, season)));
  return row;
}

describe('item 21: projectRaceDate order independence', () => {
  it('returns identical date regardless of dayRaceSlugs order', () => {
    const a = projectRaceDate('2027-05-01', 2028, {
      country: 'US',
      dayRaceSlugs: ['kentucky-derby', 'kentucky-oaks'],
    });
    const b = projectRaceDate('2027-05-01', 2028, {
      country: 'US',
      dayRaceSlugs: ['kentucky-oaks', 'kentucky-derby'],
    });
    expect(a).toBe(b);
    expect(a).toBe('2028-05-06');
  });
});

describe('items 8 & 9: US Triple Crown spacing, neighbor shift, collision resolution, and Dec 25', () => {
  it('preserves Triple Crown gaps, shifts ±3d neighbors, and separates colliding dates deterministically', async () => {
    writeFixtureFile(dir, 'venues.csv', [
      VENUES_HEADER,
      'churchill-downs,Churchill Downs,,US,Kentucky,America/Kentucky/Louisville,38.20294,-85.77003,dirt;turf,left,gallop,US,active,1609,https://www.kentuckyderby.com',
      'pimlico,Pimlico,,US,Maryland,America/New_York,39.354,-76.673,dirt,left,gallop,US,active,1609,https://www.preakness.com',
      'belmont-park,Belmont Park,,US,New York,America/New_York,40.715,-73.722,dirt;turf,left,gallop,US,active,2414,https://www.nyra.com',
      'santa-anita,Santa Anita,,US,California,America/Los_Angeles,34.139,-118.043,dirt;turf,left,gallop,US,active,1609,https://www.santaanita.com',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2027/us-graded.csv', [
      RACES_HEADER,
      'thurby-stakes,Thurby Stakes,,churchill-downs,2027-04-29,confirmed,G3,,dirt,1600,false,16:00,https://example.com/t',
      'kentucky-oaks,Kentucky Oaks,,churchill-downs,2027-04-30,confirmed,G1,,dirt,1811,false,17:51,https://example.com/o',
      'kentucky-derby,Kentucky Derby,,churchill-downs,2027-05-01,confirmed,G1,,dirt,2012,false,18:57,https://example.com/d',
      'william-walker-stakes,William Walker Stakes,,churchill-downs,2027-05-08,tentative,L,,turf,1106,false,16:00,https://example.com/w',
      'black-eyed-susan,Black-Eyed Susan,,pimlico,2027-05-22,tentative,G2,,dirt,1811,false,17:00,https://example.com/bes',
      'preakness-stakes,Preakness Stakes,,pimlico,2027-05-23,confirmed,G1,,dirt,1911,false,18:50,https://example.com/p',
      'belmont-thu,Belmont Thu,,belmont-park,2027-06-03,tentative,G2,,turf,1609,false,16:00,https://example.com/bt',
      'belmont-stakes,Belmont Stakes,,belmont-park,2027-06-05,confirmed,G1,,dirt,2414,false,18:40,https://example.com/b',
      'xmas-mon,Xmas Mon,,santa-anita,2027-12-27,tentative,G1,,dirt,1408,false,16:00,https://example.com/xm',
      'xmas-tue,Xmas Tue,,santa-anita,2027-12-28,tentative,G2,,turf,1609,false,16:00,https://example.com/xt',
    ].join('\n') + '\n');
    await importAll(db, dir, { write: true });

    const res = await projectSeason(db, 2027, 2028);
    expect(res.created).toBe(10);

    // Anchor +22d and +35d preserved
    expect((await findRace('kentucky-derby', 2028))?.onDate).toBe('2028-05-06');
    expect((await findRace('preakness-stakes', 2028))?.onDate).toBe('2028-05-28');
    expect((await findRace('belmont-stakes', 2028))?.onDate).toBe('2028-06-10');

    // Neighbors within ±3 days at same venue shift by same delta (+371)
    expect((await findRace('thurby-stakes', 2028))?.onDate).toBe('2028-05-04');
    expect((await findRace('kentucky-oaks', 2028))?.onDate).toBe('2028-05-05');
    expect((await findRace('black-eyed-susan', 2028))?.onDate).toBe('2028-05-27');
    expect((await findRace('belmont-thu', 2028))?.onDate).toBe('2028-06-08');

    // Colliding regular day shifted +7 instead of merging onto Derby Day
    expect((await findRace('william-walker-stakes', 2028))?.onDate).toBe('2028-05-13');

    // Year-end Dec 25 collision resolved inside 2028 without merging or landing on Dec 25
    const xmon = (await findRace('xmas-mon', 2028))?.onDate;
    const xtue = (await findRace('xmas-tue', 2028))?.onDate;
    expect(xmon).not.toBe('2028-12-25');
    expect(xtue).not.toBe('2028-12-25');
    expect(xmon).not.toBe(xtue);
    expect(xmon?.startsWith('2028-')).toBe(true);
    expect(xtue?.startsWith('2028-')).toBe(true);
  });
});

describe('item 5: projecting into an existing target race day with estimated time', () => {
  it('updates firstRaceAt and dateStatus when existing target day has timeEstimated=true', async () => {
    writeFixtureFile(dir, 'venues.csv', [
      VENUES_HEADER,
      'churchill-downs,Churchill Downs,,US,Kentucky,America/Kentucky/Louisville,38.20294,-85.77003,dirt;turf,left,gallop,US,active,1609,https://www.kentuckyderby.com',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2027/us-graded.csv', [
      RACES_HEADER,
      'kentucky-derby,Kentucky Derby,,churchill-downs,2027-05-01,confirmed,G1,,dirt,2012,false,18:57,https://example.com/d',
      'early-stake,Early Stake,,churchill-downs,2027-05-01,tentative,G2,,turf,1800,false,09:30,https://example.com/e',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2028/us-graded.csv', [
      RACES_HEADER,
      'kentucky-derby,Kentucky Derby,,churchill-downs,2028-05-06,confirmed,G1,,dirt,2012,false,18:57,https://example.com/d28',
    ].join('\n') + '\n');
    await importAll(db, dir, { write: true });

    await projectSeason(db, 2027, 2028);
    const [day28] = await db
      .select()
      .from(raceDays)
      .where(eq(raceDays.slug, 'churchill-downs-2028-05-06'));
    expect(day28?.dateStatus).toBe('confirmed');
    expect(day28?.firstRaceAt.toISOString()).toBe('2028-05-06T13:30:00.000Z');
  });
});

describe('item 5: projecting into an existing target race day with confirmed time', () => {

  it('keeps admin-confirmed firstRaceAt (timeEstimated=false) and warns when projected race is earlier', async () => {
    writeFixtureFile(dir, 'venues.csv', [
      VENUES_HEADER,
      'churchill-downs,Churchill Downs,,US,Kentucky,America/Kentucky/Louisville,38.20294,-85.77003,dirt;turf,left,gallop,US,active,1609,https://www.kentuckyderby.com',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2027/us-graded.csv', [
      RACES_HEADER,
      'kentucky-derby,Kentucky Derby,,churchill-downs,2027-05-01,confirmed,G1,,dirt,2012,false,18:57,https://example.com/d',
      'early-stake,Early Stake,,churchill-downs,2027-05-01,tentative,G2,,turf,1800,false,09:30,https://example.com/e',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2028/us-graded.csv', [
      RACES_HEADER,
      'kentucky-derby,Kentucky Derby,,churchill-downs,2028-05-06,confirmed,G1,,dirt,2012,false,18:57,https://example.com/d28',
    ].join('\n') + '\n');
    await importAll(db, dir, { write: true });
    await db
      .update(raceDays)
      .set({ firstRaceAt: new Date('2028-05-06T14:30:00.000Z'), timeEstimated: false })
      .where(eq(raceDays.slug, 'churchill-downs-2028-05-06'));

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const res = await projectSeason(db, 2027, 2028);
      const [day28] = await db
        .select()
        .from(raceDays)
        .where(eq(raceDays.slug, 'churchill-downs-2028-05-06'));
      expect(day28?.firstRaceAt.toISOString()).toBe('2028-05-06T14:30:00.000Z');
      expect(day28?.timeEstimated).toBe(false);
      expect(day28?.dateStatus).toBe('confirmed');
      expect(res.warnings.length).toBeGreaterThan(0);
      expect(res.warnings[0]).toContain('churchill-downs-2028-05-06');
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });
});
