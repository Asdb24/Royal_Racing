import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays, raceSeries, races } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { projectSeason, resolveRaceDayDateStatus } from '@/modules/race-days';
import { importAll } from './plan';
import { RACES_HEADER, VENUES_HEADER, writeFixtureFile } from './test-fixtures';

let db: Db;
let dir: string;

beforeEach(async () => {
  db = await createTestDb();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-datestatus-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

async function getDay(slug: string) {
  const [day] = await db.select().from(raceDays).where(eq(raceDays.slug, slug));
  return day;
}

async function getRaceDateStatus(slug: string, season: number) {
  const [row] = await db
    .select({ dateStatus: races.dateStatus })
    .from(races)
    .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
    .where(and(eq(raceSeries.slug, slug), eq(races.season, season)));
  return row?.dateStatus;
}

describe('resolveRaceDayDateStatus', () => {
  it('returns confirmed if at least one race is confirmed, else tentative', () => {
    expect(resolveRaceDayDateStatus(['confirmed', 'tentative'])).toBe('confirmed');
    expect(resolveRaceDayDateStatus(['tentative', 'confirmed'])).toBe('confirmed');
    expect(resolveRaceDayDateStatus(['confirmed'])).toBe('confirmed');
    expect(resolveRaceDayDateStatus(['tentative', 'tentative'])).toBe('tentative');
    expect(resolveRaceDayDateStatus(['tentative'])).toBe('tentative');
    expect(resolveRaceDayDateStatus([])).toBe('tentative');
  });
});

describe('race_days.date_status on an existing database', () => {
  it('repairs a stale status on days whose races did not change', async () => {
    writeFixtureFile(
      dir,
      'venues.csv',
      [
        VENUES_HEADER,
        'nakayama,Nakayama,中山競馬場,JP,Chiba,Asia/Tokyo,35.725,139.962,dirt;turf,right,gallop,JRA,active,1840,https://jra.jp/nakayama',
      ].join('\n') + '\n',
    );
    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'conf-1,Confirmed 1,確定1,nakayama,2027-01-04,confirmed,G3,,turf,2000,false,15:00,https://jra.jp/1',
        'tent-1,Tentative 1,予定1,nakayama,2027-01-04,tentative,L,,turf,1600,false,13:00,https://jra.jp/3',
        'tent-2,Tentative 2,予定2,nakayama,2027-01-05,tentative,L,,turf,1600,false,13:00,https://jra.jp/4',
      ].join('\n') + '\n',
    );
    await importAll(db, dir, { write: true });
    await db.update(raceDays).set({ dateStatus: 'tentative' }).where(eq(raceDays.slug, 'nakayama-2027-01-04'));
    await db.update(raceDays).set({ dateStatus: 'confirmed' }).where(eq(raceDays.slug, 'nakayama-2027-01-05'));

    await importAll(db, dir, { write: true });

    expect((await getDay('nakayama-2027-01-04'))?.dateStatus).toBe('confirmed');
    expect((await getDay('nakayama-2027-01-05'))?.dateStatus).toBe('tentative');
  });
});

describe('race_days.date_status transitions on import and reconcile', () => {
  it('keeps mixed days confirmed, preserves per-race status, and reverts when last confirmed leaves', async () => {
    writeFixtureFile(
      dir,
      'venues.csv',
      [
        VENUES_HEADER,
        'nakayama,Nakayama,中山競馬場,JP,Chiba,Asia/Tokyo,35.725,139.962,dirt;turf,right,gallop,JRA,active,1840,https://jra.jp/nakayama',
      ].join('\n') + '\n',
    );
    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'conf-1,Confirmed 1,確定1,nakayama,2027-01-04,confirmed,G3,,turf,2000,false,15:00,https://jra.jp/1',
        'conf-2,Confirmed 2,確定2,nakayama,2027-01-04,confirmed,G3,,turf,1800,false,14:00,https://jra.jp/2',
        'tent-1,Tentative 1,予定1,nakayama,2027-01-04,tentative,L,,turf,1600,false,13:00,https://jra.jp/3',
      ].join('\n') + '\n',
    );
    await importAll(db, dir, { write: true });

    expect((await getDay('nakayama-2027-01-04'))?.dateStatus).toBe('confirmed');
    expect(await getRaceDateStatus('conf-1', 2027)).toBe('confirmed');
    expect(await getRaceDateStatus('tent-1', 2027)).toBe('tentative');

    // Move one confirmed race away: still confirmed because conf-2 remains
    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'conf-1,Confirmed 1,確定1,nakayama,2027-01-05,confirmed,G3,,turf,2000,false,15:00,https://jra.jp/1',
        'conf-2,Confirmed 2,確定2,nakayama,2027-01-04,confirmed,G3,,turf,1800,false,14:00,https://jra.jp/2',
        'tent-1,Tentative 1,予定1,nakayama,2027-01-04,tentative,L,,turf,1600,false,13:00,https://jra.jp/3',
      ].join('\n') + '\n',
    );
    await importAll(db, dir, { write: true });
    expect((await getDay('nakayama-2027-01-04'))?.dateStatus).toBe('confirmed');
    expect((await getDay('nakayama-2027-01-05'))?.dateStatus).toBe('confirmed');

    // Move last confirmed race away: day reverts to tentative
    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'conf-1,Confirmed 1,確定1,nakayama,2027-01-05,confirmed,G3,,turf,2000,false,15:00,https://jra.jp/1',
        'conf-2,Confirmed 2,確定2,nakayama,2027-01-05,confirmed,G3,,turf,1800,false,14:00,https://jra.jp/2',
        'tent-1,Tentative 1,予定1,nakayama,2027-01-04,tentative,L,,turf,1600,false,13:00,https://jra.jp/3',
      ].join('\n') + '\n',
    );
    await importAll(db, dir, { write: true });
    expect((await getDay('nakayama-2027-01-04'))?.dateStatus).toBe('tentative');
    expect((await getDay('nakayama-2027-01-05'))?.dateStatus).toBe('confirmed');
  });
});

describe('race_days.date_status when projecting onto existing target days', () => {
  it('keeps confirmed target day confirmed and tentative target day tentative', async () => {
    writeFixtureFile(
      dir,
      'venues.csv',
      [
        VENUES_HEADER,
        'churchill-downs,Churchill Downs,,US,Kentucky,America/Kentucky/Louisville,38.20294,-85.77003,dirt;turf,left,gallop,US,active,1609,https://www.kentuckyderby.com',
        'nakayama,Nakayama,中山競馬場,JP,Chiba,Asia/Tokyo,35.725,139.962,dirt;turf,right,gallop,JRA,active,1840,https://jra.jp/nakayama',
      ].join('\n') + '\n',
    );
    writeFixtureFile(
      dir,
      'seasons/2027/us-graded.csv',
      [
        RACES_HEADER,
        'kentucky-derby,Kentucky Derby,,churchill-downs,2027-05-01,confirmed,G1,,dirt,2012,false,18:57,https://example.com/d',
        'early-stake,Early Stake,,churchill-downs,2027-05-01,tentative,G2,,turf,1800,false,09:30,https://example.com/e',
      ].join('\n') + '\n',
    );
    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'nakayama-race-a,Nakayama A,中山A,nakayama,2027-12-26,tentative,G1,,turf,2500,false,15:30,https://jra.jp/a',
        'nakayama-race-b,Nakayama B,中山B,nakayama,2027-12-26,tentative,G2,,turf,2000,false,14:00,https://jra.jp/b',
      ].join('\n') + '\n',
    );
    writeFixtureFile(
      dir,
      'seasons/2028/us-graded.csv',
      [
        RACES_HEADER,
        'kentucky-derby,Kentucky Derby,,churchill-downs,2028-05-06,confirmed,G1,,dirt,2012,false,18:57,https://example.com/d28',
      ].join('\n') + '\n',
    );
    writeFixtureFile(
      dir,
      'seasons/2028/jra-graded.csv',
      [
        RACES_HEADER,
        'nakayama-race-a,Nakayama A,中山A,nakayama,2028-12-24,tentative,G1,,turf,2500,false,15:30,https://jra.jp/a28',
      ].join('\n') + '\n',
    );
    await importAll(db, dir, { write: true });
    await projectSeason(db, 2027, 2028);

    expect((await getDay('churchill-downs-2028-05-06'))?.dateStatus).toBe('confirmed');
    expect(await getRaceDateStatus('kentucky-derby', 2028)).toBe('confirmed');
    expect(await getRaceDateStatus('early-stake', 2028)).toBe('tentative');

    expect((await getDay('nakayama-2028-12-24'))?.dateStatus).toBe('tentative');
    expect(await getRaceDateStatus('nakayama-race-a', 2028)).toBe('tentative');
    expect(await getRaceDateStatus('nakayama-race-b', 2028)).toBe('tentative');
  });
});
