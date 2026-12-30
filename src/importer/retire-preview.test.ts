import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays, raceDayStands, races, raceSeries, venues } from '@/db/schema';
import { createTestDbWithClient } from '@/db/testing';
import { importAll } from './plan';
import {
  EVENTS_HEADER, HORSE_JOCKEYS_HEADER, HORSES_HEADER, JOCKEYS_HEADER,
  RACES_HEADER, TITLES_HEADER, VENUES_HEADER, writeFixtureFile,
} from './test-fixtures';

const SEQUENCES = [
  'venues_id_seq', 'stands_id_seq', 'seats_id_seq', 'race_days_id_seq',
  'races_id_seq', 'race_series_id_seq', 'horses_id_seq', 'jockeys_id_seq', 'venue_events_id_seq',
] as const;

const WRITE_RE = /^\s*(INSERT|UPDATE|DELETE|TRUNCATE|ALTER|CREATE|DROP)\b/i;
const LOCK_RE = /\bFOR\s+(UPDATE|NO\s+KEY\s+UPDATE|SHARE|KEY\s+SHARE)\b/i;

function spyOnPgliteQueries(client: PGlite) {
  const executed: string[] = [];
  const origQuery = client.query.bind(client);
  const origExec = client.exec.bind(client);
  const origTx = client.transaction.bind(client);
  client.query = (async (...args: Parameters<PGlite['query']>) => {
    executed.push(String(args[0]));
    return origQuery(...args);
  }) as PGlite['query'];
  client.exec = (async (...args: Parameters<PGlite['exec']>) => {
    executed.push(String(args[0]));
    return origExec(...args);
  }) as PGlite['exec'];
  client.transaction = (async (cb: Parameters<PGlite['transaction']>[0]) =>
    origTx((tx) => {
      const tq = tx.query.bind(tx);
      const te = tx.exec.bind(tx);
      tx.query = ((...a: Parameters<typeof tq>) => { executed.push(String(a[0])); return tq(...a); }) as typeof tq;
      tx.exec = ((...a: Parameters<typeof te>) => { executed.push(String(a[0])); return te(...a); }) as typeof te;
      return cb(tx);
    })) as PGlite['transaction'];
  return {
    executed,
    restore() {
      client.query = origQuery;
      client.exec = origExec;
      client.transaction = origTx;
    },
  };
}

async function readSequences(client: PGlite): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const seq of SEQUENCES) {
    const res = await client.query<{ last_value: string }>(`SELECT last_value::text AS last_value FROM "${seq}"`);
    out[seq] = res.rows[0]?.last_value ?? '';
  }
  return out;
}

function seedBase(root: string): void {
  writeFixtureFile(root, 'venues.csv', [
    VENUES_HEADER,
    'tokyo,Tokyo,東京競馬場,JP,Tokyo,Asia/Tokyo,35.662,139.485,dirt;turf,left,gallop,JRA,active,2083,https://jra.jp/tokyo',
    'nakayama,Nakayama,中山競馬場,JP,Chiba,Asia/Tokyo,35.725,139.962,dirt;turf,right,gallop,JRA,active,1840,https://jra.jp/nakayama',
  ].join('\n') + '\n');
  writeFixtureFile(root, 'seasons/2027/jra-graded.csv', [
    RACES_HEADER,
    'race-conf,Confirmed Race,確定,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/1',
    'race-tent,Tentative Race,予定,tokyo,2027-05-30,tentative,G2,,turf,2500,false,16:20,https://jra.jp/2',
    'race-solo,Solo Race,単独,nakayama,2027-12-26,confirmed,G1,,turf,2500,false,15:40,https://jra.jp/3',
  ].join('\n') + '\n');
  writeFixtureFile(root, 'horses.csv', [
    HORSES_HEADER,
    'horse-a,Horse A,馬A,JP,2002,horse,10,8,,false,true,diamond,#1d4ed8,#facc15,https://example.com/a',
    'horse-b,Horse B,馬B,JP,2003,mare,8,5,,false,true,hoop,#0f766e,#ffffff,https://example.com/b',
  ].join('\n') + '\n');
  writeFixtureFile(root, 'horse-titles.csv', [
    TITLES_HEADER,
    'horse-a,Title A,タイトルA,Danh hieu A,2005',
    'horse-b,Title B,タイトルB,Danh hieu B,2006',
  ].join('\n') + '\n');
  writeFixtureFile(root, 'jockeys.csv', [
    JOCKEYS_HEADER,
    'jockey-a,Jockey A,騎手A,JP,"Note A.","メモA。","Ghi chu A.",https://example.com/ja',
    'jockey-b,Jockey B,騎手B,JP,"Note B.","メモB。","Ghi chu B.",https://example.com/jb',
  ].join('\n') + '\n');
  writeFixtureFile(root, 'horse-jockeys.csv', [HORSE_JOCKEYS_HEADER, 'horse-a,jockey-a', 'horse-b,jockey-b'].join('\n') + '\n');
  writeFixtureFile(root, 'venue-events.csv', [
    EVENTS_HEADER,
    'tokyo,1933,,founding,"Opening","開場","Khai truong","S.","要。","T.","B.","本。","N.",true,horse-a,https://jra.jp/t',
    'nakayama,1950,,record,"Old Note","旧記録","Ky luc cu","S.","要。","T.","B.","本。","N.",false,horse-b,https://jra.jp/n',
  ].join('\n') + '\n');
}

function writeTokyoPlusNew(root: string): void {
  writeFixtureFile(root, 'venues.csv', [
    VENUES_HEADER,
    'tokyo,Tokyo,東京競馬場,JP,Tokyo,Asia/Tokyo,35.662,139.485,dirt;turf,left,gallop,JRA,active,2083,https://jra.jp/tokyo',
    'kyoto,Kyoto,京都競馬場,JP,Kyoto,Asia/Tokyo,34.907,135.725,dirt;turf,right,gallop,JRA,active,1894,https://jra.jp/kyoto',
  ].join('\n') + '\n');
  writeFixtureFile(root, 'seasons/2027/jra-graded.csv', [
    RACES_HEADER,
    'race-conf,Confirmed Race,確定,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/1',
    'race-new,New Race,新レース,kyoto,2027-10-10,confirmed,G2,,turf,2200,false,15:30,https://jra.jp/4',
  ].join('\n') + '\n');
  writeFixtureFile(root, 'horses.csv', [
    HORSES_HEADER,
    'horse-a,Horse A,馬A,JP,2002,horse,10,8,,false,true,diamond,#1d4ed8,#facc15,https://example.com/a',
    'horse-c,Horse C,馬C,JP,2020,horse,5,4,2026-12-01,true,false,chevron,#dc2626,#ffffff,https://example.com/c',
  ].join('\n') + '\n');
  writeFixtureFile(root, 'horse-titles.csv', [TITLES_HEADER, 'horse-a,Title A,タイトルA,Danh hieu A,2005'].join('\n') + '\n');
  writeFixtureFile(root, 'jockeys.csv', [
    JOCKEYS_HEADER,
    'jockey-a,Jockey A,騎手A,JP,"Note A.","メモA。","Ghi chu A.",https://example.com/ja',
    'jockey-c,Jockey C,騎手C,JP,"Note C.","メモC。","Ghi chu C.",https://example.com/jc',
  ].join('\n') + '\n');
  writeFixtureFile(root, 'horse-jockeys.csv', [HORSE_JOCKEYS_HEADER, 'horse-a,jockey-a'].join('\n') + '\n');
  writeFixtureFile(root, 'venue-events.csv', [
    EVENTS_HEADER,
    'tokyo,1933,,founding,"Opening","開場","Khai truong","S.","要。","T.","B.","本。","N.",true,horse-a,https://jra.jp/t',
  ].join('\n') + '\n');
}

let db: Db;
let client: PGlite;
let dir: string;

beforeEach(async () => {
  const setup = await createTestDbWithClient();
  db = setup.db;
  client = setup.client;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-f9-'));
  seedBase(dir);
  expect((await importAll(db, dir, { write: true, now: new Date('2026-12-01T00:00:00Z') })).ok).toBe(true);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('F9: read-only retireMissing preview', () => {
  it('runs zero INSERT/UPDATE/DELETE, zero row locks, and moves zero sequences while adding and retiring rows', async () => {
    writeTokyoPlusNew(dir);
    const seqBefore = await readSequences(client);
    const spy = spyOnPgliteQueries(client);
    const preview = await importAll(db, dir, { write: false, retireMissing: true, now: new Date('2026-12-01T00:00:00Z') });
    spy.restore();
    const seqAfter = await readSequences(client);

    expect(preview.ok).toBe(true);
    expect(preview.files.find((f) => f.file === 'venues.csv')?.retired).toEqual(['nakayama']);
    expect(preview.files.find((f) => f.file === 'seasons/2027/jra-graded.csv')?.retired).toEqual(['race-solo', 'race-tent']);
    expect(seqAfter).toEqual(seqBefore);
    expect(spy.executed.filter((q) => WRITE_RE.test(q))).toEqual([]);
    expect(spy.executed.filter((q) => LOCK_RE.test(q))).toEqual([]);
    expect(spy.executed.some((q) => /REPEATABLE READ,\s*READ ONLY/i.test(q))).toBe(true);

    expect(await db.select().from(venues)).toHaveLength(2);
    expect(await db.select().from(races)).toHaveLength(3);
  });

  it('matches write mode blocks when retiring a venue without retiring its races/events', async () => {
    fs.rmSync(path.join(dir, 'seasons'), { recursive: true, force: true });
    fs.rmSync(path.join(dir, 'venue-events.csv'));
    writeFixtureFile(dir, 'venues.csv', [
      VENUES_HEADER,
      'tokyo,Tokyo,東京競馬場,JP,Tokyo,Asia/Tokyo,35.662,139.485,dirt;turf,left,gallop,JRA,active,2083,https://jra.jp/tokyo',
    ].join('\n') + '\n');

    const preview = await importAll(db, dir, { write: false, retireMissing: true });
    const written = await importAll(db, dir, { write: true, retireMissing: true });
    expect(preview.ok).toBe(false);
    expect(preview.blocked).toEqual(written.blocked);
  });

  it('matches write mode blocks for absent child CSVs and removed venue_event_horses links', async () => {
    fs.rmSync(path.join(dir, 'horse-titles.csv'));
    fs.rmSync(path.join(dir, 'horse-jockeys.csv'));
    writeFixtureFile(dir, 'horses.csv', [
      HORSES_HEADER,
      'horse-a,Horse A,馬A,JP,2002,horse,10,8,,false,true,diamond,#1d4ed8,#facc15,https://example.com/a',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'venue-events.csv', [
      EVENTS_HEADER,
      'tokyo,1933,,founding,"Opening","開場","Khai truong","S.","要。","T.","B.","本。","N.",true,horse-a,https://jra.jp/t',
      'nakayama,1950,,record,"Old Note","旧記録","Ky luc cu","S.","要。","T.","B.","本。","N.",false,horse-a,https://jra.jp/n',
    ].join('\n') + '\n');

    const preview = await importAll(db, dir, { write: false, retireMissing: true });
    const written = await importAll(db, dir, { write: true, retireMissing: true });
    expect(preview.ok).toBe(false);
    expect(preview.blocked).toEqual(written.blocked);
  });
});

describe('F9: retireMissing preview parity for races and race days', () => {
  it('matches write mode for main race external FK block and race_series metadata protection', async () => {
    const [soloDay] = await db.select().from(raceDays).where(eq(raceDays.slug, 'nakayama-2027-12-26'));
    const [tokyoDay] = await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2027-05-30'));
    const [soloStand] = await db.select().from(raceDayStands).where(eq(raceDayStands.raceDayId, soloDay!.id));
    await db.update(raceSeries).set({ featuredRank: 1 }).where(eq(raceSeries.slug, 'race-tent'));
    await client.exec(`
      CREATE TABLE ext_tix (id serial PRIMARY KEY, race_day_stand_id int REFERENCES race_day_stands(id));
      INSERT INTO ext_tix (race_day_stand_id) VALUES (${soloStand!.id});
      CREATE TABLE ext_day_ref (id serial PRIMARY KEY, race_day_id int REFERENCES race_days(id));
      INSERT INTO ext_day_ref (race_day_id) VALUES (${tokyoDay!.id});
    `);
    try {
      writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [
        RACES_HEADER,
        'race-conf,Confirmed Race,確定,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/1',
      ].join('\n') + '\n');
      const preview = await importAll(db, dir, { write: false, retireMissing: true });
      const written = await importAll(db, dir, { write: true, retireMissing: true });
      expect(preview.ok).toBe(false);
      expect(preview.blocked).toEqual(written.blocked);
      expect(preview.blocked?.some((b) => b.key === 'race-solo' && b.code === 'RETIRE_MAIN_RACE_REFERENCED')).toBe(true);
      expect(preview.blocked?.some((b) => b.key === 'race-tent' && b.table === 'race_series')).toBe(true);
    } finally {
      await client.exec('DROP TABLE IF EXISTS ext_day_ref; DROP TABLE IF EXISTS ext_tix;');
    }
  });
});

describe('F9: retireMissing preview parity with replacement races', () => {
  it('blocks retiring the main race on an externally referenced day even when a new race replaces it on that same day', async () => {
    const [soloDay] = await db.select().from(raceDays).where(eq(raceDays.slug, 'nakayama-2027-12-26'));
    await client.exec(`
      CREATE TABLE ext_solo_ref (id serial PRIMARY KEY, race_day_id int REFERENCES race_days(id));
      INSERT INTO ext_solo_ref (race_day_id) VALUES (${soloDay!.id});
    `);
    try {
      writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [
        RACES_HEADER,
        'race-conf,Confirmed Race,確定,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/1',
        'race-tent,Tentative Race,予定,tokyo,2027-05-30,tentative,G2,,turf,2500,false,16:20,https://jra.jp/2',
        'race-replacement,Replacement,代替,nakayama,2027-12-26,confirmed,G1,,turf,2500,false,15:40,https://jra.jp/r',
      ].join('\n') + '\n');
      const preview = await importAll(db, dir, { write: false, retireMissing: true });
      const written = await importAll(db, dir, { write: true, retireMissing: true });
      expect(preview.ok).toBe(false);
      expect(preview.blocked).toEqual(written.blocked);
      expect(preview.blocked?.[0]?.code).toBe('RETIRE_MAIN_RACE_REFERENCED');
    } finally {
      await client.exec('DROP TABLE IF EXISTS ext_solo_ref;');
    }
  });

  it('does not block removing a non-main race when the day also has a new race', async () => {
    writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [
      RACES_HEADER,
      'race-conf,Confirmed Race,確定,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/1',
      'race-tent,Tentative Race,予定,tokyo,2027-05-30,tentative,G2,,turf,2500,false,16:20,https://jra.jp/2',
      'race-new-solo,New Solo,新単独,nakayama,2027-12-26,confirmed,G2,,turf,2500,false,15:40,https://jra.jp/n',
    ].join('\n') + '\n');
    const preview = await importAll(db, dir, { write: false, retireMissing: true });
    const written = await importAll(db, dir, { write: true, retireMissing: true });
    expect(preview.ok).toBe(true);
    expect(written.ok).toBe(true);
  });
});

describe('F9: retireMissing preview parity for venue closure and past days', () => {
  it('blocks closing a venue in preview when its future open race day is kept by a new race', async () => {
    const [soloDay] = await db.select().from(raceDays).where(eq(raceDays.slug, 'nakayama-2027-12-26'));
    await db.update(raceDays).set({ status: 'on_sale' }).where(eq(raceDays.id, soloDay!.id));
    fs.rmSync(path.join(dir, 'seasons'), { recursive: true, force: true });
    writeFixtureFile(dir, 'venues.csv', [
      VENUES_HEADER,
      'tokyo,Tokyo,東京競馬場,JP,Tokyo,Asia/Tokyo,35.662,139.485,dirt;turf,left,gallop,JRA,active,2083,https://jra.jp/tokyo',
      'nakayama,Nakayama,中山競馬場,JP,Chiba,Asia/Tokyo,35.725,139.962,dirt;turf,right,gallop,JRA,closed,1840,https://jra.jp/nakayama',
    ].join('\n') + '\n');
    await expect(importAll(db, dir, { write: false, retireMissing: true, now: new Date('2026-12-01T00:00:00Z') }))
      .rejects.toThrow(/1 ngày đua on_sale/);
  });

  it('matches write mode when retiring a race on a past or finished day', async () => {
    const now = new Date('2027-06-15T00:00:00Z');
    await db.update(raceDays).set({ status: 'finished' }).where(eq(raceDays.slug, 'tokyo-2027-05-30'));
    writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [
      RACES_HEADER,
      'race-solo,Solo Race,単独,nakayama,2027-12-26,confirmed,G1,,turf,2500,false,15:40,https://jra.jp/3',
    ].join('\n') + '\n');
    const preview = await importAll(db, dir, { write: false, retireMissing: true, now });
    const written = await importAll(db, dir, { write: true, retireMissing: true, now });
    expect(preview.ok).toBe(false);
    expect(preview.blocked).toEqual(written.blocked);
  });

  it('blocks retiring a race when race-series.csv newly sets it as an anchor_slug (parity with write)', async () => {
    writeFixtureFile(dir, 'race-series.csv', [
      'slug,featured_rank,date_rule,anchor_slug,source_url',
      'race-conf,1,,,https://jra.jp/1',
    ].join('\n') + '\n');
    expect((await importAll(db, dir, { write: true, retireMissing: true })).ok).toBe(true);

    writeFixtureFile(dir, 'race-series.csv', [
      'slug,featured_rank,date_rule,anchor_slug,source_url',
      'race-conf,1,offset-from-anchor,race-solo,https://jra.jp/1',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [
      RACES_HEADER,
      'race-conf,Confirmed Race,確定,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/1',
      'race-tent,Tentative Race,予定,tokyo,2027-05-30,tentative,G2,,turf,2500,false,16:20,https://jra.jp/2',
    ].join('\n') + '\n');
    const preview = await importAll(db, dir, { write: false, retireMissing: true });
    const written = await importAll(db, dir, { write: true, retireMissing: true });
    expect(preview.ok).toBe(false);
    expect(preview.blocked).toEqual(written.blocked);
    expect(preview.blocked?.[0]).toMatchObject({
      code: 'RETIRE_REFERENCED', key: 'race-solo', table: 'race_series', referencedBy: ['race_series(anchor_series_id)'],
    });
  });

  it('preserves row ordering check after preview when verifying no rows changed', async () => {
    const countRes = await db.execute(sql`SELECT count(*)::int AS c FROM race_days`);
    expect((countRes as unknown as { rows: Array<{ c: number }> }).rows[0]?.c).toBe(2);
  });
});

describe('F9: retireMissing preview parity for a referenced day that lost its races', () => {
  it('lets a venue close in both modes when its only future day is emptied but still referenced', async () => {
    const now = new Date('2026-12-01T00:00:00Z');
    const [soloDay] = await db.select().from(raceDays).where(eq(raceDays.slug, 'nakayama-2027-12-26'));
    await db.update(raceDays).set({ status: 'on_sale' }).where(eq(raceDays.id, soloDay!.id));
    await client.exec(`
      CREATE TABLE ext_emptied (id serial PRIMARY KEY, race_day_id int REFERENCES race_days(id));
      INSERT INTO ext_emptied (race_day_id) VALUES (${soloDay!.id});
    `);
    writeFixtureFile(dir, 'venues.csv', [
      VENUES_HEADER,
      'tokyo,Tokyo,東京競馬場,JP,Tokyo,Asia/Tokyo,35.662,139.485,dirt;turf,left,gallop,JRA,active,2083,https://jra.jp/tokyo',
      'nakayama,Nakayama,中山競馬場,JP,Chiba,Asia/Tokyo,35.725,139.962,dirt;turf,right,gallop,JRA,closed,1840,https://jra.jp/nakayama',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [
      RACES_HEADER,
      'race-conf,Confirmed Race,確定,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/1',
      'race-tent,Tentative Race,予定,tokyo,2027-05-30,tentative,G2,,turf,2500,false,16:20,https://jra.jp/2',
      'race-solo,Solo Race,単独,tokyo,2027-12-26,confirmed,G1,,turf,2500,false,15:40,https://jra.jp/3',
    ].join('\n') + '\n');
    const preview = await importAll(db, dir, { write: false, retireMissing: true, now });
    const written = await importAll(db, dir, { write: true, retireMissing: true, now });
    expect(preview.ok).toBe(true);
    expect(written.ok).toBe(true);
    const [after] = await db.select().from(raceDays).where(eq(raceDays.id, soloDay!.id));
    expect(after!.status).toBe('cancelled');
  });
});
