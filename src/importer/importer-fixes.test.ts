import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import type { Db } from '@/db/client';
import { imports, raceDays, raceSeries, races, venueEvents } from '@/db/schema';
import { createTestDbWithClient } from '@/db/testing';
import { getVenue } from '@/modules/catalog';
import { getRaceDay, projectSeason } from '@/modules/race-days';
import { readCsv } from './csv';
import { z } from 'zod';
import { importAll } from './plan';
import { EVENTS_HEADER, RACES_HEADER, VENUES_HEADER, writeFixtureFile } from './test-fixtures';

let db: Db;
let client: PGlite;
let dir: string;

beforeEach(async () => {
  const setup = await createTestDbWithClient();
  db = setup.db;
  client = setup.client;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-impfix-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('items 3 & 4: departed race day reconciliation', () => {
  it('recomputes dateStatus and firstRaceAt when the last confirmed race leaves a shared day', async () => {
    writeFixtureFile(dir, 'venues.csv', [
      VENUES_HEADER,
      'nakayama,Nakayama,中山競馬場,JP,Chiba,Asia/Tokyo,35.725,139.962,dirt;turf,right,gallop,JRA,active,1840,https://jra.jp/nakayama',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [
      RACES_HEADER,
      'race-a,Race A,レースA,nakayama,2027-01-04,tentative,G3,,turf,2000,false,15:00,https://jra.jp/a',
      'race-b,Race B,レースB,nakayama,2027-01-04,confirmed,G3,,turf,1600,false,09:00,https://jra.jp/b',
    ].join('\n') + '\n');
    await importAll(db, dir, { write: true });
    expect((await db.select().from(raceDays).where(eq(raceDays.slug, 'nakayama-2027-01-04')))[0]?.dateStatus).toBe('confirmed');

    writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [
      RACES_HEADER,
      'race-a,Race A,レースA,nakayama,2027-01-04,tentative,G3,,turf,2000,false,15:00,https://jra.jp/a',
      'race-b,Race B,レースB,nakayama,2027-01-05,confirmed,G3,,turf,1600,false,09:00,https://jra.jp/b',
    ].join('\n') + '\n');
    await importAll(db, dir, { write: true });

    const [day] = await db.select().from(raceDays).where(eq(raceDays.slug, 'nakayama-2027-01-04'));
    expect(day?.dateStatus).toBe('tentative');
    expect(day?.firstRaceAt.toISOString()).toBe('2027-01-04T01:00:00.000Z');
  });

  it('preserves admin-confirmed firstRaceAt on old day when another race departs', async () => {
    writeFixtureFile(dir, 'venues.csv', [
      VENUES_HEADER,
      'nakayama,Nakayama,中山競馬場,JP,Chiba,Asia/Tokyo,35.725,139.962,dirt;turf,right,gallop,JRA,active,1840,https://jra.jp/nakayama',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [
      RACES_HEADER,
      'race-a,Race A,レースA,nakayama,2027-01-04,confirmed,G3,,turf,2000,false,15:00,https://jra.jp/a',
      'race-b,Race B,レースB,nakayama,2027-01-04,tentative,G3,,turf,1600,false,12:00,https://jra.jp/b',
    ].join('\n') + '\n');
    await importAll(db, dir, { write: true });
    await db
      .update(raceDays)
      .set({ firstRaceAt: new Date('2027-01-04T00:45:00.000Z'), timeEstimated: false, editedByAdminAt: new Date() })
      .where(eq(raceDays.slug, 'nakayama-2027-01-04'));

    writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [
      RACES_HEADER,
      'race-a,Race A,レースA,nakayama,2027-01-04,confirmed,G3,,turf,2000,false,15:00,https://jra.jp/a',
      'race-b,Race B,レースB,nakayama,2027-01-05,tentative,G3,,turf,1600,false,12:00,https://jra.jp/b',
    ].join('\n') + '\n');
    await importAll(db, dir, { write: true });

    const [day] = await db.select().from(raceDays).where(eq(raceDays.slug, 'nakayama-2027-01-04'));
    expect(day?.dateStatus).toBe('confirmed');
    expect(day?.firstRaceAt.toISOString()).toBe('2027-01-04T00:45:00.000Z');
    expect(day?.timeEstimated).toBe(false);
  });

});

describe('item 4: empty confirmed race day deletion or cancellation', () => {
  it('deletes unreferenced empty confirmed race day when sole race moves', async () => {
    writeFixtureFile(dir, 'venues.csv', [
      VENUES_HEADER,
      'tokyo,Tokyo,東京競馬場,JP,Tokyo,Asia/Tokyo,35.662,139.485,dirt;turf,left,gallop,JRA,active,2083,https://jra.jp/tokyo',
      'nakayama,Nakayama,中山競馬場,JP,Chiba,Asia/Tokyo,35.725,139.962,dirt;turf,right,gallop,JRA,active,1840,https://jra.jp/nakayama',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [
      RACES_HEADER,
      'tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/d',
    ].join('\n') + '\n');
    await importAll(db, dir, { write: true });

    writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [
      RACES_HEADER,
      'tokyo-yushun,Tokyo Yushun,日本ダービー,nakayama,2027-06-06,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/d',
    ].join('\n') + '\n');
    await importAll(db, dir, { write: true });

    expect(await getRaceDay(db, 'tokyo-2027-05-30')).toBeNull();
    const tokyo = await getVenue(db, 'tokyo', { now: new Date('2027-01-01T00:00:00Z') });
    expect(tokyo?.upcomingRaceDays).toEqual([]);
  });

  it('cancels instead of deleting empty race day when referenced by an external FK', async () => {
    writeFixtureFile(dir, 'venues.csv', [
      VENUES_HEADER,
      'tokyo,Tokyo,東京競馬場,JP,Tokyo,Asia/Tokyo,35.662,139.485,dirt;turf,left,gallop,JRA,active,2083,https://jra.jp/tokyo',
      'nakayama,Nakayama,中山競馬場,JP,Chiba,Asia/Tokyo,35.725,139.962,dirt;turf,right,gallop,JRA,active,1840,https://jra.jp/nakayama',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [
      RACES_HEADER,
      'tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/d',
    ].join('\n') + '\n');
    await importAll(db, dir, { write: true });

    const [tokyoDay] = await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2027-05-30'));
    await client.exec(`
      CREATE TABLE temp_external_orders (
        id integer PRIMARY KEY,
        race_day_id integer NOT NULL REFERENCES race_days(id)
      );
      INSERT INTO temp_external_orders (id, race_day_id) VALUES (1, ${tokyoDay!.id});
    `);
    try {
      writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [
        RACES_HEADER,
        'tokyo-yushun,Tokyo Yushun,日本ダービー,nakayama,2027-06-06,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/d',
      ].join('\n') + '\n');
      await importAll(db, dir, { write: true });

      const after = await getRaceDay(db, 'tokyo-2027-05-30');
      expect(after?.status).toBe('cancelled');
      expect(after?.races).toHaveLength(0);
    } finally {
      await client.exec('DROP TABLE temp_external_orders');
    }
  });
});

describe('item 6: multi-season series name determinism', () => {
  it('uses latest season name and reaches changed=0 on second run', async () => {
    writeFixtureFile(dir, 'venues.csv', [
      VENUES_HEADER,
      'nakayama,Nakayama,中山競馬場,JP,Chiba,Asia/Tokyo,35.725,139.962,dirt;turf,right,gallop,JRA,active,1840,https://jra.jp/nakayama',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [
      RACES_HEADER,
      'arima-kinen,Arima Kinen,有馬記念,nakayama,2027-12-26,confirmed,G1,,turf,2500,false,15:40,https://jra.jp/2027',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2028/jra-graded.csv', [
      RACES_HEADER,
      'arima-kinen,Arima Kinen Renamed,有馬記念,nakayama,2028-12-24,tentative,G1,,turf,2500,false,15:40,https://jra.jp/2028',
    ].join('\n') + '\n');

    await importAll(db, dir, { write: true });
    const [s1] = await db.select().from(raceSeries).where(eq(raceSeries.slug, 'arima-kinen'));
    const r2 = await importAll(db, dir, { write: true });
    const [s2] = await db.select().from(raceSeries).where(eq(raceSeries.slug, 'arima-kinen'));
    const r3 = await importAll(db, dir, { write: true });

    expect(s1?.nameEn).toBe('Arima Kinen Renamed');
    expect(s2?.nameEn).toBe('Arima Kinen Renamed');
    expect(r2.files.every((f) => f.added === 0 && f.changed === 0)).toBe(true);
    expect(r3.files.every((f) => f.added === 0 && f.changed === 0)).toBe(true);
  });
});

describe('item 11: block races on closed, suspended, or non-gallop venues', () => {
  it('rejects with file and line and writes nothing', async () => {
    writeFixtureFile(dir, 'venues.csv', [
      VENUES_HEADER,
      'ghost-track,Ghost Track,,US,California,America/Los_Angeles,34.0,-118.0,dirt,left,gallop,US,closed,1609,https://example.com/g',
      'susp-track,Suspended Track,,US,California,America/Los_Angeles,34.0,-118.0,dirt,left,gallop,US,suspended,1609,https://example.com/s',
      'obihiro,Obihiro,帯広競馬場,JP,Hokkaido,Asia/Tokyo,42.922,143.164,dirt,straight,banei,NAR,active,200,https://example.com/o',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2027/us-graded.csv', [
      RACES_HEADER,
      'ghost-cup,Ghost Cup,,ghost-track,2027-05-01,confirmed,G3,,dirt,1600,false,,https://example.com/gc',
      'susp-cup,Susp Cup,,susp-track,2027-05-02,confirmed,G3,,dirt,1600,false,,https://example.com/sc',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2027/nar-dirt.csv', [
      RACES_HEADER,
      'banei-cup,Banei Cup,ばんえい記念,obihiro,2027-03-20,confirmed,G1,,dirt,200,false,,https://example.com/bc',
    ].join('\n') + '\n');

    await expect(importAll(db, dir, { write: true })).rejects.toThrow(
      /nar-dirt\.csv dòng 2[\s\S]*us-graded\.csv dòng 2[\s\S]*us-graded\.csv dòng 3/,
    );
    expect(await db.select().from(raceDays)).toHaveLength(0);
  });
});

describe('item 12: preserve admin-confirmed firstRaceAt on re-import', () => {
  it('keeps firstRaceAt when timeEstimated=false unless race date itself changes', async () => {
    writeFixtureFile(dir, 'venues.csv', [
      VENUES_HEADER,
      'tokyo,Tokyo,東京競馬場,JP,Tokyo,Asia/Tokyo,35.662,139.485,dirt;turf,left,gallop,JRA,active,2083,https://jra.jp/tokyo',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [
      RACES_HEADER,
      'tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/v1',
    ].join('\n') + '\n');
    await importAll(db, dir, { write: true });
    await db
      .update(raceDays)
      .set({ firstRaceAt: new Date('2027-05-30T00:45:00.000Z'), timeEstimated: false, editedByAdminAt: new Date() })
      .where(eq(raceDays.slug, 'tokyo-2027-05-30'));

    writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [
      RACES_HEADER,
      'tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/v2',
    ].join('\n') + '\n');
    await importAll(db, dir, { write: true });

    const [after] = await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2027-05-30'));
    expect(after?.firstRaceAt.toISOString()).toBe('2027-05-30T00:45:00.000Z');
    expect(after?.timeEstimated).toBe(false);
  });
});

describe('item 13: venue timezone change recalculates all upcoming seasons', () => {
  it('updates both CSV and projected upcoming seasons without double-shifting, and leaves past untouched', async () => {
    writeFixtureFile(dir, 'venues.csv', [
      VENUES_HEADER,
      'turfway,Turfway,,US,Kentucky,America/Chicago,39.025,-84.634,synthetic,left,gallop,US,active,1609,https://example.com/tw',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2027/us-graded.csv', [
      RACES_HEADER,
      'tw-past,TW Past,,turfway,2027-01-10,confirmed,G3,,synthetic,1800,false,17:00,https://example.com/p',
      'tw-race,TW Race,,turfway,2027-03-20,confirmed,G3,,synthetic,1800,false,17:00,https://example.com/r',
    ].join('\n') + '\n');
    await importAll(db, dir, { write: true });
    await projectSeason(db, 2027, 2028);

    const [pastBefore] = await db
      .select({ startsAt: races.startsAt })
      .from(races)
      .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
      .where(and(eq(raceSeries.slug, 'tw-past'), eq(races.season, 2027)));

    writeFixtureFile(dir, 'venues.csv', [
      VENUES_HEADER,
      'turfway,Turfway,,US,Kentucky,America/New_York,39.025,-84.634,synthetic,left,gallop,US,active,1609,https://example.com/tw',
    ].join('\n') + '\n');
    await importAll(db, dir, { write: true, now: new Date('2027-02-01T00:00:00Z') });

    const updated = await db
      .select({ slug: raceSeries.slug, season: races.season, startsAt: races.startsAt })
      .from(races)
      .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id));
    const byKey = new Map(updated.map((r) => [`${r.slug}:${r.season}`, r.startsAt?.toISOString()]));

    expect(byKey.get('tw-past:2027')).toBe(pastBefore?.startsAt?.toISOString());
    expect(byKey.get('tw-race:2027')).toBe('2027-03-20T21:00:00.000Z');
    expect(byKey.get('tw-race:2028')).toBe('2028-03-18T21:00:00.000Z');

    // Also test venues.csv only (no seasons/ dir)
    fs.rmSync(path.join(dir, 'seasons'), { recursive: true, force: true });
    writeFixtureFile(dir, 'venues.csv', [
      VENUES_HEADER,
      'turfway,Turfway,,US,Kentucky,America/Chicago,39.025,-84.634,synthetic,left,gallop,US,active,1609,https://example.com/tw',
    ].join('\n') + '\n');
    await importAll(db, dir, { write: true, now: new Date('2027-02-01T00:00:00Z') });

    const [dayAfter] = await db.select().from(raceDays).where(eq(raceDays.slug, 'turfway-2027-03-20'));
    expect(dayAfter?.firstRaceAt.toISOString()).toBe('2027-03-20T16:00:00.000Z');
  });
});

describe('items 19, 20, and 22: aborted report, cross-file move, event rename, CSV edge cases', () => {
  it('matches returned report with imports table when aborted by missing rows', async () => {
    writeFixtureFile(dir, 'venues.csv', [
      VENUES_HEADER,
      'nakayama,Nakayama,中山競馬場,JP,Chiba,Asia/Tokyo,35.725,139.962,dirt;turf,right,gallop,JRA,active,1840,https://jra.jp/nakayama',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [
      RACES_HEADER,
      'race-a,Race A,レースA,nakayama,2027-01-04,confirmed,G3,,turf,2000,false,,https://jra.jp/a',
      'race-b,Race B,レースB,nakayama,2027-01-10,confirmed,G3,,turf,1600,false,,https://jra.jp/b',
    ].join('\n') + '\n');
    await importAll(db, dir, { write: true });

    writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [
      RACES_HEADER,
      'race-a,Race A,レースA,nakayama,2027-01-04,confirmed,G3,,turf,2200,false,,https://jra.jp/a',
    ].join('\n') + '\n');
    const report = await importAll(db, dir, { write: true });
    expect(report.ok).toBe(false);
    const rep = report.files.find((f) => f.file === 'seasons/2027/jra-graded.csv');
    expect(rep).toEqual({
      file: 'seasons/2027/jra-graded.csv',
      added: 0,
      changed: 0,
      missing: ['race-b'],
    });
    const logs = await db
      .select()
      .from(imports)
      .where(eq(imports.file, 'seasons/2027/jra-graded.csv'));
    expect(logs.at(-1)).toMatchObject({ added: 0, changed: 0, missing: 1, ok: false });
  });

});

describe('item 20: cross-file move and venue-event rename', () => {
  it('treats moving a race between two files of the same season as an update', async () => {
    writeFixtureFile(dir, 'venues.csv', [
      VENUES_HEADER,
      'tokyo,Tokyo,東京競馬場,JP,Tokyo,Asia/Tokyo,35.662,139.485,dirt;turf,left,gallop,JRA,active,2083,https://jra.jp/tokyo',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2027/jra-listed.csv', [
      RACES_HEADER,
      'capital-stakes,Capital Stakes,キャピタルS,tokyo,2027-11-29,confirmed,L,,turf,1600,false,,https://jra.jp/l',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [
      RACES_HEADER,
      'tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,,https://jra.jp/g',
    ].join('\n') + '\n');
    await importAll(db, dir, { write: true });

    writeFixtureFile(dir, 'seasons/2027/jra-listed.csv', RACES_HEADER + '\n');
    writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [
      RACES_HEADER,
      'tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,,https://jra.jp/g',
      'capital-stakes,Capital Stakes,キャピタルS,tokyo,2027-11-29,confirmed,G3,,turf,1600,false,,https://jra.jp/g',
    ].join('\n') + '\n');

    const report = await importAll(db, dir, { write: true });
    expect(report.ok).toBe(true);
    expect(report.files.find((f) => f.file === 'seasons/2027/jra-listed.csv')?.missing).toEqual([]);
    expect(report.files.find((f) => f.file === 'seasons/2027/jra-graded.csv')?.changed).toBe(1);
  });

  it('rejects renaming venue-event title_en instead of creating a duplicate', async () => {
    writeFixtureFile(dir, 'venues.csv', [
      VENUES_HEADER,
      'tokyo,Tokyo,東京競馬場,JP,Tokyo,Asia/Tokyo,35.662,139.485,dirt;turf,left,gallop,JRA,active,2083,https://jra.jp/tokyo',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'venue-events.csv', [
      EVENTS_HEADER,
      'tokyo,1933,,founding,"Opening","開場","Khai trương","S.","要。","T.","B.","本。","N.",true,,https://jra.jp/tokyo',
    ].join('\n') + '\n');
    await importAll(db, dir, { write: true });

    writeFixtureFile(dir, 'venue-events.csv', [
      EVENTS_HEADER,
      'tokyo,1933,,founding,"Opening day","開場","Khai trương","S.","要。","T.","B.","本。","N.",true,,https://jra.jp/tokyo',
    ].join('\n') + '\n');
    await expect(importAll(db, dir, { write: true })).rejects.toThrow(/Opening[\s\S]*Opening day/);
    await expect(importAll(db, dir, { write: true, allowMissing: true })).rejects.toThrow(
      /Opening[\s\S]*Opening day/,
    );
    expect(await db.select().from(venueEvents)).toHaveLength(1);
  });

  it('skips whitespace-only CSV lines and includes line number for quote errors', () => {
    const schema = z.object({ a: z.string(), b: z.string() });
    expect(readCsv('a,b\n   \n\t \n1,2\n', schema, 'ws.csv')).toEqual([{ a: '1', b: '2' }]);
    expect(() => readCsv('a,b\n1, "two,2"\n', schema, 'q.csv')).toThrow(/q\.csv dòng 2:/);
    expect(() => readCsv('a,b\r\n1,"x\r\ny"\r\n2,"bad"extra\r\n', schema, 'q2.csv')).toThrow(
      /q2\.csv dòng 4:/,
    );
  });
});
