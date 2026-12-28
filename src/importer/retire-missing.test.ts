import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import type { Db } from '@/db/client';
import {
  horseJockeys,
  horses,
  horseTitles,
  imports,
  jockeys,
  raceDays,
  raceDayStands,
  races,
  raceSeries,
  stands,
  venueEventHorses,
  venueEvents,
  venues,
} from '@/db/schema';
import { createTestDbWithClient } from '@/db/testing';
import { importAll } from './plan';
import {
  EVENTS_HEADER,
  HORSE_JOCKEYS_HEADER,
  HORSES_HEADER,
  JOCKEYS_HEADER,
  RACES_HEADER,
  TITLES_HEADER,
  VENUES_HEADER,
  writeFixtureFile,
} from './test-fixtures';

let db: Db;
let client: PGlite;
let dir: string;

function seedBaseTracks(root: string): void {
  writeFixtureFile(
    root,
    'venues.csv',
    [
      VENUES_HEADER,
      'tokyo,Tokyo,東京競馬場,JP,Tokyo,Asia/Tokyo,35.662,139.485,dirt;turf,left,gallop,JRA,active,2083,https://jra.jp/tokyo',
      'nakayama,Nakayama,中山競馬場,JP,Chiba,Asia/Tokyo,35.725,139.962,dirt;turf,right,gallop,JRA,active,1840,https://jra.jp/nakayama',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    root,
    'seasons/2027/jra-graded.csv',
    [
      RACES_HEADER,
      'race-conf,Confirmed Race,確定,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/1',
      'race-tent,Tentative Race,予定,tokyo,2027-05-30,tentative,G2,,turf,2500,false,16:20,https://jra.jp/2',
      'race-solo,Solo Race,単独,nakayama,2027-12-26,confirmed,G1,,turf,2500,false,15:40,https://jra.jp/3',
    ].join('\n') + '\n',
  );
}

function seedCatalog(root: string): void {
  writeFixtureFile(
    root,
    'horses.csv',
    [
      HORSES_HEADER,
      'horse-a,Horse A,馬A,JP,2002,horse,10,8,,false,true,diamond,#1d4ed8,#facc15,https://example.com/a',
      'horse-b,Horse B,馬B,JP,2003,mare,8,5,,false,true,hoop,#0f766e,#ffffff,https://example.com/b',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    root,
    'horse-titles.csv',
    [
      TITLES_HEADER,
      'horse-a,Title A,タイトルA,Danh hieu A,2005',
      'horse-b,Title B,タイトルB,Danh hieu B,2006',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    root,
    'jockeys.csv',
    [
      JOCKEYS_HEADER,
      'jockey-a,Jockey A,騎手A,JP,"Note A.","メモA。","Ghi chu A.",https://example.com/ja',
      'jockey-b,Jockey B,騎手B,JP,"Note B.","メモB。","Ghi chu B.",https://example.com/jb',
    ].join('\n') + '\n',
  );
  writeFixtureFile(root, 'horse-jockeys.csv', [HORSE_JOCKEYS_HEADER, 'horse-a,jockey-a', 'horse-b,jockey-b'].join('\n') + '\n');
  writeFixtureFile(
    root,
    'venue-events.csv',
    [
      EVENTS_HEADER,
      'tokyo,1933,,founding,"Opening","開場","Khai truong","S.","要。","T.","B.","本。","N.",true,horse-a,https://jra.jp/t',
      'nakayama,1950,,record,"Old Note","旧記録","Ky luc cu","S.","要。","T.","B.","本。","N.",false,horse-b,https://jra.jp/n',
    ].join('\n') + '\n',
  );
}

function writeTokyoOnly(root: string): void {
  writeFixtureFile(
    root,
    'venues.csv',
    [
      VENUES_HEADER,
      'tokyo,Tokyo,東京競馬場,JP,Tokyo,Asia/Tokyo,35.662,139.485,dirt;turf,left,gallop,JRA,active,2083,https://jra.jp/tokyo',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    root,
    'seasons/2027/jra-graded.csv',
    [
      RACES_HEADER,
      'race-conf,Confirmed Race,確定,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/1',
      'race-tent,Tentative Race,予定,tokyo,2027-05-30,tentative,G2,,turf,2500,false,16:20,https://jra.jp/2',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    root,
    'horses.csv',
    [HORSES_HEADER, 'horse-a,Horse A,馬A,JP,2002,horse,10,8,,false,true,diamond,#1d4ed8,#facc15,https://example.com/a'].join('\n') + '\n',
  );
  writeFixtureFile(root, 'horse-titles.csv', [TITLES_HEADER, 'horse-a,Title A,タイトルA,Danh hieu A,2005'].join('\n') + '\n');
  writeFixtureFile(
    root,
    'jockeys.csv',
    [JOCKEYS_HEADER, 'jockey-a,Jockey A,騎手A,JP,"Note A.","メモA。","Ghi chu A.",https://example.com/ja'].join('\n') + '\n',
  );
  writeFixtureFile(root, 'horse-jockeys.csv', [HORSE_JOCKEYS_HEADER, 'horse-a,jockey-a'].join('\n') + '\n');
  writeFixtureFile(
    root,
    'venue-events.csv',
    [EVENTS_HEADER, 'tokyo,1933,,founding,"Opening","開場","Khai truong","S.","要。","T.","B.","本。","N.",true,horse-a,https://jra.jp/t'].join('\n') + '\n',
  );
}

async function createExternalFkFixtures(): Promise<void> {
  const [soloDay] = await db.select().from(raceDays).where(eq(raceDays.slug, 'nakayama-2027-12-26'));
  const [soloStand] = await db.select().from(raceDayStands).where(eq(raceDayStands.raceDayId, soloDay!.id));
  const [horseB] = await db.select().from(horses).where(eq(horses.slug, 'horse-b'));
  const [jockeyB] = await db.select().from(jockeys).where(eq(jockeys.slug, 'jockey-b'));
  const [eventN] = await db.select().from(venueEvents).where(eq(venueEvents.titleEn, 'Old Note'));

  await client.exec(`
    CREATE SCHEMA ext_booking;
    CREATE TABLE ext_booking.tickets (
      id serial PRIMARY KEY,
      race_day_stand_id int REFERENCES public.race_day_stands(id),
      venue_slug text REFERENCES public.venues(slug)
    );
    INSERT INTO ext_booking.tickets (race_day_stand_id, venue_slug) VALUES (${soloStand!.id}, 'nakayama');

    CREATE TABLE ext_horse_notes (
      id serial PRIMARY KEY,
      horse_id int REFERENCES horses(id),
      event_id int REFERENCES venue_events(id),
      h_id int,
      j_id int,
      FOREIGN KEY (h_id, j_id) REFERENCES horse_jockeys(horse_id, jockey_id)
    );
    INSERT INTO ext_horse_notes (horse_id, event_id, h_id, j_id)
    VALUES (${horseB!.id}, ${eventN!.id}, ${horseB!.id}, ${jockeyB!.id});
  `);
}

beforeEach(async () => {
  const setup = await createTestDbWithClient();
  db = setup.db;
  client = setup.client;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-retire-'));
  seedBaseTracks(dir);
  seedCatalog(dir);
  expect((await importAll(db, dir, { write: true })).ok).toBe(true);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('--retire-missing core validation and dry-run', () => {
  it('rejects combining allowMissing and retireMissing', async () => {
    await expect(
      importAll(db, dir, { write: true, allowMissing: true, retireMissing: true }),
    ).rejects.toThrow(/allowMissing|retireMissing/);
  });

  it('keeps non-retire FileImportReport free of retired property', async () => {
    const rep = await importAll(db, dir, { write: false });
    expect(rep.ok).toBe(true);
    expect(rep.files.every((f) => !('retired' in f))).toBe(true);
  });

  it('dry-runs check --retire-missing without mutating DB or imports', async () => {
    const beforeImports = (await db.select().from(imports)).length;
    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [RACES_HEADER, 'race-tent,Tentative Race,予定,tokyo,2027-05-30,tentative,G2,,turf,2500,false,16:20,https://jra.jp/2'].join('\n') + '\n',
    );
    const check = await importAll(db, dir, { write: false, retireMissing: true });
    expect(check.ok).toBe(true);
    expect(check.files.find((f) => f.file === 'seasons/2027/jra-graded.csv')?.retired).toEqual(['race-conf', 'race-solo']);
    expect(await db.select().from(races)).toHaveLength(3);
    expect(await db.select().from(imports)).toHaveLength(beforeImports);
  });
});

describe('--retire-missing race and event retirement', () => {
  it('retires races, cleans empty race_days/race_series, and reverts mixed day to tentative', async () => {
    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [RACES_HEADER, 'race-tent,Tentative Race,予定,tokyo,2027-05-30,tentative,G2,,turf,2500,false,16:20,https://jra.jp/2'].join('\n') + '\n',
    );
    const rep = await importAll(db, dir, { write: true, retireMissing: true });
    expect(rep.ok).toBe(true);
    expect(rep.files.find((f) => f.file === 'seasons/2027/jra-graded.csv')?.retired).toEqual(['race-conf', 'race-solo']);
    expect(await db.select().from(races)).toHaveLength(1);
    expect(await db.select().from(raceSeries)).toHaveLength(1);
    expect(await db.select().from(raceDays).where(eq(raceDays.slug, 'nakayama-2027-12-26'))).toHaveLength(0);
    expect((await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2027-05-30')))[0]?.dateStatus).toBe('tentative');
  });

  it('retires renamed venue_events cleanly via --retire-missing while still blocking otherwise', async () => {
    writeFixtureFile(
      dir,
      'venue-events.csv',
      [
        EVENTS_HEADER,
        'tokyo,1933,,founding,"Opening day","開場","Khai truong","S.","要。","T.","B.","本。","N.",true,horse-a,https://jra.jp/t',
        'nakayama,1950,,record,"Old Note","旧記録","Ky luc cu","S.","要。","T.","B.","本。","N.",false,horse-b,https://jra.jp/n',
      ].join('\n') + '\n',
    );
    await expect(importAll(db, dir, { write: true })).rejects.toThrow(/Opening[\s\S]*Opening day/);
    await expect(importAll(db, dir, { write: true, allowMissing: true })).rejects.toThrow(/Opening[\s\S]*Opening day/);
    const rep = await importAll(db, dir, { write: true, retireMissing: true });
    expect(rep.ok).toBe(true);
    expect(rep.files.find((f) => f.file === 'venue-events.csv')?.retired).toEqual(['tokyo|1933|Opening']);
    expect(rep.files.find((f) => f.file === 'venue-events.csv')?.added).toBe(1);
    expect((await db.select().from(venueEvents)).map((e) => e.titleEn).sort()).toEqual(['Old Note', 'Opening day']);
    expect(await db.select().from(venueEventHorses)).toHaveLength(2);
  });
});

describe('--retire-missing venue cascade retirement', () => {
  it('retires venue + its races + its events together in one run, and horse/jockey/title links', async () => {
    writeTokyoOnly(dir);
    const rep = await importAll(db, dir, { write: true, retireMissing: true });
    expect(rep.ok).toBe(true);
    expect(await db.select().from(venues)).toHaveLength(1);
    expect(await db.select().from(stands)).toHaveLength(4);
    expect(await db.select().from(horses)).toHaveLength(1);
    expect(await db.select().from(jockeys)).toHaveLength(1);
    expect(await db.select().from(horseTitles)).toHaveLength(1);
    expect(await db.select().from(horseJockeys)).toHaveLength(1);
    expect(await db.select().from(venueEvents)).toHaveLength(1);
    expect(await db.select().from(venueEventHorses)).toHaveLength(1);
  });

  it('blocks retiring a venue when its active races/events are not retired in the same run', async () => {
    fs.rmSync(path.join(dir, 'seasons'), { recursive: true, force: true });
    fs.rmSync(path.join(dir, 'venue-events.csv'));
    writeFixtureFile(
      dir,
      'venues.csv',
      [VENUES_HEADER, 'tokyo,Tokyo,東京競馬場,JP,Tokyo,Asia/Tokyo,35.662,139.485,dirt;turf,left,gallop,JRA,active,2083,https://jra.jp/tokyo'].join('\n') + '\n',
    );
    const rep = await importAll(db, dir, { write: true, retireMissing: true });
    expect(rep.ok).toBe(false);
    expect(rep.blocked?.some((b) => b.table === 'venues' && b.key === 'nakayama')).toBe(true);
    expect(await db.select().from(venues)).toHaveLength(2);
  });

  it('blocks retiring horses/jockeys when their child CSVs are absent instead of cascade-deleting', async () => {
    fs.rmSync(path.join(dir, 'horse-titles.csv'));
    fs.rmSync(path.join(dir, 'horse-jockeys.csv'));
    fs.rmSync(path.join(dir, 'venue-events.csv'));
    writeFixtureFile(
      dir,
      'horses.csv',
      [HORSES_HEADER, 'horse-a,Horse A,馬A,JP,2002,horse,10,8,,false,true,diamond,#1d4ed8,#facc15,https://example.com/a'].join('\n') + '\n',
    );
    writeFixtureFile(
      dir,
      'jockeys.csv',
      [JOCKEYS_HEADER, 'jockey-a,Jockey A,騎手A,JP,"Note A.","メモA。","Ghi chu A.",https://example.com/ja'].join('\n') + '\n',
    );
    const rep = await importAll(db, dir, { write: true, retireMissing: true });
    expect(rep.ok).toBe(false);
    const horseBlock = rep.blocked?.find((b) => b.table === 'horses' && b.key === 'horse-b');
    const jockeyBlock = rep.blocked?.find((b) => b.table === 'jockeys' && b.key === 'jockey-b');
    expect(horseBlock?.referencedBy.some((r) => r.includes('horse_titles'))).toBe(true);
    expect(horseBlock?.referencedBy.some((r) => r.includes('horse_jockeys'))).toBe(true);
    expect(horseBlock?.referencedBy.some((r) => r.includes('venue_event_horses'))).toBe(true);
    expect(jockeyBlock?.referencedBy.some((r) => r.includes('horse_jockeys'))).toBe(true);
    expect(await db.select().from(horses)).toHaveLength(2);
    expect(await db.select().from(jockeys)).toHaveLength(2);
    expect(await db.select().from(horseTitles)).toHaveLength(2);
    expect(await db.select().from(horseJockeys)).toHaveLength(2);
    expect(await db.select().from(venueEventHorses)).toHaveLength(2);
  });
});

describe('--retire-missing dynamic external FK rollback', () => {
  it('aborts whole tx and reports refs for public and cross-schema FKs incl non-id and composite', async () => {
    await createExternalFkFixtures();
    try {
      writeFixtureFile(
        dir,
        'seasons/2027/jra-graded.csv',
        [
          RACES_HEADER,
          'race-conf,Confirmed Race,確定,tokyo,2027-05-30,confirmed,G1,,turf,2600,false,15:40,https://jra.jp/1',
          'race-tent,Tentative Race,予定,tokyo,2027-05-30,tentative,G2,,turf,2500,false,16:20,https://jra.jp/2',
        ].join('\n') + '\n',
      );
      writeFixtureFile(dir, 'horse-jockeys.csv', [HORSE_JOCKEYS_HEADER, 'horse-a,jockey-a'].join('\n') + '\n');
      writeFixtureFile(
        dir,
        'venue-events.csv',
        [EVENTS_HEADER, 'tokyo,1933,,founding,"Opening","開場","Khai truong","S.","要。","T.","B.","本。","N.",true,horse-a,https://jra.jp/t'].join('\n') + '\n',
      );

      const rep = await importAll(db, dir, { write: true, retireMissing: true });
      expect(rep.ok).toBe(false);
      expect(rep.blocked?.length).toBeGreaterThanOrEqual(3);
      expect(rep.blocked?.some((b) => b.key === 'race-solo')).toBe(true);
      expect(rep.blocked?.some((b) => b.key === 'horse-b|jockey-b')).toBe(true);
      expect(rep.blocked?.some((b) => b.key === 'nakayama|1950|Old Note')).toBe(true);
      expect(rep.files.every((f) => f.added === 0 && f.changed === 0)).toBe(true);

      expect(await db.select().from(races).where(eq(races.distanceM, 2600))).toHaveLength(0);
      expect(await db.select().from(races)).toHaveLength(3);
      expect(await db.select().from(horseJockeys)).toHaveLength(2);
      expect(await db.select().from(venueEvents)).toHaveLength(2);
      expect((await db.select().from(imports)).some((l) => !l.ok && l.added === 0 && l.changed === 0)).toBe(true);
    } finally {
      await client.exec('DROP TABLE IF EXISTS ext_horse_notes; DROP SCHEMA IF EXISTS ext_booking CASCADE;');
    }
  });
});
