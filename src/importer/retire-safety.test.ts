import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import type { Db } from '@/db/client';
import { horses, imports, raceDays, raceDayStands, races } from '@/db/schema';
import { createTestDbWithClient } from '@/db/testing';
import { parseMaxRetireArg } from './cli';
import { formatRetireBlockVi } from './format-vi';
import { importAll } from './plan';
import { HORSES_HEADER, RACES_HEADER, VENUES_HEADER, writeFixtureFile } from './test-fixtures';

const LOCAL_HEADER =
  'slug,name_en,name_ja,venue_slug,on_date,date_status,grade,pending_grade,local_grade,surface,distance_m,obstacle,start_local,source_url';

function dateOfDay(n: number): string {
  const d = new Date(Date.UTC(2027, 0, 1 + n));
  return d.toISOString().slice(0, 10);
}

function makeBaneiRows(count: number): string {
  const rows = [LOCAL_HEADER];
  for (let i = 1; i <= count; i++) {
    rows.push(
      `banei-${i},Banei ${i},ばんえい${i},obihiro,${dateOfDay(i)},tentative,,,BG2,dirt,200,false,,https://www.banei-keiba.or.jp`,
    );
  }
  return rows.join('\n') + '\n';
}

function makeHorseRows(count: number): string {
  const rows = [HORSES_HEADER];
  for (let i = 1; i <= count; i++) {
    rows.push(
      `horse-${i},Horse ${i},馬${i},JP,2005,horse,10,5,,false,true,diamond,#1d4ed8,#facc15,https://example.com/${i}`,
    );
  }
  return rows.join('\n') + '\n';
}

let db: Db;
let client: PGlite;
let dir: string;

beforeEach(async () => {
  const setup = await createTestDbWithClient();
  db = setup.db;
  client = setup.client;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-retire-safe-'));
  writeFixtureFile(
    dir,
    'venues.csv',
    [
      VENUES_HEADER,
      'tokyo,Tokyo,東京競馬場,JP,Tokyo,Asia/Tokyo,35.662,139.485,dirt;turf,left,gallop,JRA,active,2083,https://jra.jp/tokyo',
      'obihiro,Obihiro,帯広競馬場,JP,Hokkaido,Asia/Tokyo,42.922,143.164,dirt,straight,banei,NAR,active,200,https://www.banei-keiba.or.jp',
    ].join('\n') + '\n',
  );
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('retire safety: mass-retirement threshold', () => {
  it('rejects invalid maxRetire values or combining with retireMissing=false', async () => {
    await expect(importAll(db, dir, { write: true, maxRetire: 5 })).rejects.toThrow(/maxRetire/);
    await expect(
      importAll(db, dir, { write: true, retireMissing: true, maxRetire: -1 }),
    ).rejects.toThrow(/maxRetire/);
    await expect(
      importAll(db, dir, { write: true, retireMissing: true, maxRetire: 1.5 }),
    ).rejects.toThrow(/maxRetire/);
  });

  it('blocks header-only file removing >10 and >5% unless --max-retire is given', async () => {
    writeFixtureFile(dir, 'seasons/2027/banei.csv', makeBaneiRows(27));
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);

    writeFixtureFile(dir, 'seasons/2027/banei.csv', `${LOCAL_HEADER}\n`);

    const checkBlocked = await importAll(db, dir, { write: false, retireMissing: true });
    expect(checkBlocked.ok).toBe(false);
    expect(checkBlocked.blocked?.[0]).toMatchObject({
      code: 'RETIRE_SAFETY_THRESHOLD',
      file: 'seasons/2027/banei.csv',
      retireCount: 27,
    });
    expect(formatRetireBlockVi(checkBlocked.blocked![0]!)).toMatch(/banei\.csv[\s\S]*27[\s\S]*max-retire/);

    const blocked = await importAll(db, dir, { write: true, retireMissing: true });
    expect(blocked.ok).toBe(false);
    expect(blocked.files.every((f) => f.added === 0 && f.changed === 0)).toBe(true);
    expect(await db.select().from(races)).toHaveLength(27);
    expect((await db.select().from(imports)).some((l) => !l.ok && l.added === 0 && l.changed === 0)).toBe(true);

    const tooLow = await importAll(db, dir, { write: true, retireMissing: true, maxRetire: 26 });
    expect(tooLow.ok).toBe(false);
    expect(await db.select().from(races)).toHaveLength(27);

    const allowed = await importAll(db, dir, { write: true, retireMissing: true, maxRetire: 27 });
    expect(allowed.ok).toBe(true);
    expect(await db.select().from(races)).toHaveLength(0);
  });

  it('enforces exact >10 AND >5% boundary for season and non-season files', async () => {
    writeFixtureFile(dir, 'horses.csv', makeHorseRows(20));
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);

    // 10/20 = 50% but count is NOT > 10 -> allowed
    writeFixtureFile(dir, 'horses.csv', makeHorseRows(10));
    expect((await importAll(db, dir, { write: true, retireMissing: true })).ok).toBe(true);
    expect(await db.select().from(horses)).toHaveLength(10);

    // Seed 300 banei races; removing 15 is exactly 5.0% (NOT > 5%) -> allowed
    writeFixtureFile(dir, 'seasons/2027/banei.csv', makeBaneiRows(300));
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);
    writeFixtureFile(dir, 'seasons/2027/banei.csv', makeBaneiRows(285));
    expect((await importAll(db, dir, { write: true, retireMissing: true })).ok).toBe(true);
    expect(await db.select().from(races)).toHaveLength(285);

    // Now seed 300 again; removing 16 is 5.33% (> 5%) AND 16 > 10 -> blocked
    writeFixtureFile(dir, 'seasons/2027/banei.csv', makeBaneiRows(300));
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);
    writeFixtureFile(dir, 'seasons/2027/banei.csv', makeBaneiRows(284));
    expect((await importAll(db, dir, { write: true, retireMissing: true })).ok).toBe(false);
    expect(await db.select().from(races)).toHaveLength(300);
  });

  it('parses --max-retire <n> and --max-retire=<n> strictly and rejects duplicates', () => {
    expect(parseMaxRetireArg(['--dir', 'data'])).toBeUndefined();
    expect(parseMaxRetireArg(['--max-retire', '27'])).toBe(27);
    expect(parseMaxRetireArg(['--max-retire=27'])).toBe(27);
    expect(() => parseMaxRetireArg(['--max-retire=abc'])).toThrow(/--max-retire/);
    expect(() => parseMaxRetireArg(['--max-retire', '10', '--max-retire', '50'])).toThrow(/--max-retire/);
    expect(() => parseMaxRetireArg(['--max-retire', '10', '--max-retire=50'])).toThrow(/--max-retire/);
  });
});

describe('retire safety: main race of ticketed race day (race_days FK)', () => {
  it('blocks retiring main race of a referenced day even when other races remain, naming the day', async () => {
    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'race-main,Main G1,主役,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/m',
        'race-sub,Sub G2,サブ,tokyo,2027-05-30,confirmed,G2,,turf,2000,false,15:00,https://jra.jp/s',
      ].join('\n') + '\n',
    );
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);
    const [day] = await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2027-05-30'));
    await client.exec(`
      CREATE TABLE ext_day_tickets (id serial PRIMARY KEY, race_day_id int REFERENCES race_days(id));
      INSERT INTO ext_day_tickets (race_day_id) VALUES (${day!.id});
    `);
    try {
      // Removing non-main race while main stays -> ALLOWED
      writeFixtureFile(
        dir,
        'seasons/2027/jra-graded.csv',
        [
          RACES_HEADER,
          'race-main,Main G1,主役,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/m',
        ].join('\n') + '\n',
      );
      expect((await importAll(db, dir, { write: true, retireMissing: true })).ok).toBe(true);

      // Re-add sub race, then try removing main race while sub stays -> BLOCKED naming day slug
      writeFixtureFile(
        dir,
        'seasons/2027/jra-graded.csv',
        [
          RACES_HEADER,
          'race-main,Main G1,主役,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/m',
          'race-sub,Sub G2,サブ,tokyo,2027-05-30,confirmed,G2,,turf,2000,false,15:00,https://jra.jp/s',
        ].join('\n') + '\n',
      );
      expect((await importAll(db, dir, { write: true })).ok).toBe(true);

      writeFixtureFile(
        dir,
        'seasons/2027/jra-graded.csv',
        [
          RACES_HEADER,
          'race-sub,Sub G2,サブ,tokyo,2027-05-30,confirmed,G2,,turf,2000,false,15:00,https://jra.jp/s',
          'race-new-g1,New G1,新G1,tokyo,2027-05-30,confirmed,G1,,turf,2500,false,16:00,https://jra.jp/n',
        ].join('\n') + '\n',
      );
      const rep = await importAll(db, dir, { write: true, retireMissing: true });
      expect(rep.ok).toBe(false);
      const block = rep.blocked?.find((b) => b.key === 'race-main');
      expect(block?.code).toBe('RETIRE_MAIN_RACE_REFERENCED');
      if (block?.code === 'RETIRE_MAIN_RACE_REFERENCED') {
        expect(block.raceDaySlug).toBe('tokyo-2027-05-30');
        expect(formatRetireBlockVi(block)).toContain('tokyo-2027-05-30');
      }
      expect(await db.select().from(races)).toHaveLength(2);
    } finally {
      await client.exec('DROP TABLE IF EXISTS ext_day_tickets');
    }
  });
});

describe('retire safety: main race of ticketed race day (race_day_stands FK)', () => {

  it('blocks retiring Listed main race over null-grade race when tickets reference race_day_stands', async () => {
    writeFixtureFile(
      dir,
      'seasons/2027/nar-dirt.csv',
      [
        LOCAL_HEADER,
        'race-listed,Listed Main,リステッド,tokyo,2027-06-01,confirmed,L,,,dirt,1600,false,,https://jra.jp/l',
        'race-local,Local Sub,ローカル,tokyo,2027-06-01,confirmed,,,重賞,dirt,1400,false,,https://jra.jp/loc',
      ].join('\n') + '\n',
    );
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);
    const [day] = await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2027-06-01'));
    const [stand] = await db.select().from(raceDayStands).where(eq(raceDayStands.raceDayId, day!.id));
    await client.exec(`
      CREATE TABLE ext_stand_tickets (id serial PRIMARY KEY, race_day_stand_id int REFERENCES race_day_stands(id));
      INSERT INTO ext_stand_tickets (race_day_stand_id) VALUES (${stand!.id});
    `);
    try {
      writeFixtureFile(
        dir,
        'seasons/2027/nar-dirt.csv',
        [
          LOCAL_HEADER,
          'race-local,Local Sub,ローカル,tokyo,2027-06-01,confirmed,,,重賞,dirt,1400,false,,https://jra.jp/loc',
        ].join('\n') + '\n',
      );
      const rep = await importAll(db, dir, { write: true, retireMissing: true });
      expect(rep.ok).toBe(false);
      const block = rep.blocked?.find((b) => b.key === 'race-listed');
      expect(block?.code).toBe('RETIRE_MAIN_RACE_REFERENCED');
      if (block?.code === 'RETIRE_MAIN_RACE_REFERENCED') {
        expect(block.raceDaySlug).toBe('tokyo-2027-06-01');
      }
      expect(await db.select().from(races)).toHaveLength(2);
    } finally {
      await client.exec('DROP TABLE IF EXISTS ext_stand_tickets');
    }
  });

});

describe('retire safety: combined main-race and direct race FK reason', () => {
  it('includes direct race FK references alongside day FK references in main-race block reason', async () => {
    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'race-main,Main G1,主役,tokyo,2027-06-02,confirmed,G1,,turf,2400,false,,https://jra.jp/m',
        'race-sub,Sub G2,サブ,tokyo,2027-06-02,confirmed,G2,,turf,2000,false,,https://jra.jp/s',
      ].join('\n') + '\n',
    );
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);
    const [day] = await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2027-06-02'));
    const [mainRace] = await db
      .select()
      .from(races)
      .where(and(eq(races.raceDayId, day!.id), eq(races.grade, 'G1')));
    await client.exec(`
      CREATE TABLE ext_combo_tickets (id serial PRIMARY KEY, race_day_id int REFERENCES race_days(id));
      INSERT INTO ext_combo_tickets (race_day_id) VALUES (${day!.id});
      CREATE TABLE ext_combo_results (id serial PRIMARY KEY, race_id int REFERENCES races(id));
      INSERT INTO ext_combo_results (race_id) VALUES (${mainRace!.id});
    `);
    try {
      writeFixtureFile(
        dir,
        'seasons/2027/jra-graded.csv',
        [RACES_HEADER, 'race-sub,Sub G2,サブ,tokyo,2027-06-02,confirmed,G2,,turf,2000,false,,https://jra.jp/s'].join('\n') + '\n',
      );
      const rep = await importAll(db, dir, { write: true, retireMissing: true });
      expect(rep.ok).toBe(false);
      const block = rep.blocked?.find((b) => b.key === 'race-main');
      expect(block?.code).toBe('RETIRE_MAIN_RACE_REFERENCED');
      const reason = block ? formatRetireBlockVi(block) : '';
      expect(reason).toContain('tokyo-2027-06-02');
      expect(reason).toContain('ext_combo_tickets');
      expect(reason).toContain('ext_combo_results');
    } finally {
      await client.exec('DROP TABLE IF EXISTS ext_combo_results; DROP TABLE IF EXISTS ext_combo_tickets;');
    }
  });
});

describe('retire safety: race days that are over', () => {
  it('keeps the races of a past or finished day and names the day', async () => {
    const now = new Date('2027-06-01T00:00:00Z');
    const row = (slug: string, onDate: string) => `${slug},${slug},,tokyo,${onDate},confirmed,G1,,turf,2400,false,15:40,https://jra.jp/${slug}`;
    const writeRaces = (...rows: string[]) => writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [RACES_HEADER, ...rows].join('\n') + '\n');
    writeRaces(row('past', '2027-05-30'), row('done', '2027-06-06'), row('ahead', '2027-06-13'), row('kept', '2027-06-20'));
    await importAll(db, dir, { write: true, now });
    await db.update(raceDays).set({ status: 'finished' }).where(eq(raceDays.slug, 'tokyo-2027-06-06'));

    writeRaces(row('kept', '2027-06-20'));
    for (const write of [false, true]) {
      const report = await importAll(db, dir, { write, retireMissing: true, now });
      expect(report.ok).toBe(false);
      expect(report.blocked).toMatchObject([
        { code: 'RETIRE_RACE_DAY_OVER', key: 'done', raceDaySlug: 'tokyo-2027-06-06' },
        { code: 'RETIRE_RACE_DAY_OVER', key: 'past', raceDaySlug: 'tokyo-2027-05-30' },
      ]);
    }
    expect(await db.select().from(races)).toHaveLength(4);
  });
});
