import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import type { Db } from '@/db/client';
import { horses, jockeys, raceDays, venues } from '@/db/schema';
import { createTestDbWithClient } from '@/db/testing';
import { importAll } from '@/importer/plan';
import { getVenue, listHorses, listJockeys, listVenues } from './index';

function writeFile(root: string, rel: string, content: string): void {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}

function seedFixtures(dir: string): void {
  writeFile(
    dir,
    'venues.csv',
    [
      'slug,name_en,name_ja,country,region,timezone,lat,lng,surface,direction,discipline,organiser,status,circumference_m,source_url',
      'nakayama,Nakayama Racecourse,中山競馬場,JP,Chiba,Asia/Tokyo,35.72556,139.9625,dirt;turf,right,gallop,JRA,active,1840,https://japanracing.jp/nakayama',
      'churchill-downs,Churchill Downs,チャーチルダウンズ競馬場,US,Kentucky,America/Kentucky/Louisville,38.20294,-85.77003,dirt;turf,left,gallop,US,active,1609,https://www.kentuckyderby.com',
    ].join('\n') + '\n',
  );
  writeFile(
    dir,
    'seasons/2027/jra-graded.csv',
    [
      'slug,name_en,name_ja,venue_slug,on_date,date_status,grade,pending_grade,surface,distance_m,obstacle,start_local,source_url',
      'past-race,Past Race,過去レース,nakayama,2027-01-10,confirmed,G3,,turf,1600,false,,https://jra.jp/2027',
      'future-race,Future Race,未来レース,nakayama,2027-06-10,confirmed,G2,,turf,2000,false,,https://jra.jp/2027',
      'draft-race,Draft Race,下書きレース,nakayama,2027-07-10,confirmed,G3,,turf,1800,false,,https://jra.jp/2027',
      'cancelled-race,Cancelled Race,中止レース,nakayama,2027-08-10,confirmed,G3,,turf,1800,false,,https://jra.jp/2027',
    ].join('\n') + '\n',
  );
  writeFile(
    dir,
    'horses.csv',
    [
      'slug,name,name_ja,country,foaled_year,sex,starts,wins,record_as_of,active,legend,silk_pattern,silk_color_a,silk_color_b,source_url',
      'deep-impact,Deep Impact,ディープインパクト,JP,2002,horse,14,12,,false,true,diamond,#1d4ed8,#facc15,https://example.com/di',
      'tie-horse-b,Same Name,,US,2020,horse,5,2,,false,false,spot,#000000,#ffffff,https://example.com/b',
      'tie-horse-a,Same Name,,US,2020,horse,5,2,,false,false,spot,#000000,#ffffff,https://example.com/a',
    ].join('\n') + '\n',
  );
  writeFile(
    dir,
    'jockeys.csv',
    [
      'slug,name,name_ja,country,note_en,note_ja,note_vi,source_url',
      'yutaka-take,Yutaka Take,武豊,JP,"Legend.","名手。","Huyền thoại.",https://example.com/take',
      'tie-jockey-b,Same Jockey,,US,"Note.","注。","Ghi chú.",https://example.com/jb',
      'tie-jockey-a,Same Jockey,,US,"Note.","注。","Ghi chú.",https://example.com/ja',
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
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-catfix-'));
  seedFixtures(dir);
  const report = await importAll(db, dir, { write: true });
  expect(report.ok).toBe(true);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('item 2: catalog NFKC and whitespace search', () => {
  it('matches half-width katakana, full-width ASCII, and full-width spaces', async () => {
    expect((await listHorses(db, { q: 'ﾃﾞｨｰﾌﾟ' })).map((h) => h.slug)).toEqual(['deep-impact']);
    expect((await listHorses(db, { q: 'Ｄｅｅｐ　Ｉｍｐａｃｔ' })).map((h) => h.slug)).toEqual([
      'deep-impact',
    ]);
    expect((await listJockeys(db, { q: '　Ｙｕｔａｋａ　　Ｔａｋｅ　' })).map((j) => j.slug)).toEqual([
      'yutaka-take',
    ]);
    expect((await listVenues(db, { q: 'ﾁｬｰﾁﾙﾀﾞｳﾝｽﾞ' })).map((v) => v.slug)).toEqual([
      'churchill-downs',
    ]);
    expect((await listHorses(db, { q: 'Deep\u0000 Impact' })).map((h) => h.slug)).toEqual([
      'deep-impact',
    ]);
    expect((await listJockeys(db, { q: 'Yutaka\u0000 Take' })).map((j) => j.slug)).toEqual([
      'yutaka-take',
    ]);
    expect((await listVenues(db, { q: 'Churchill\u0000 Downs' })).map((v) => v.slug)).toEqual([
      'churchill-downs',
    ]);
  });
});

describe('items 7 and 14: venue visibility and upcoming raceCount', () => {
  it('hides draft and keeps cancelled with status in getVenue; counts only upcoming active races in 1 SQL query', async () => {
    await db
      .update(raceDays)
      .set({ status: 'draft' })
      .where(eq(raceDays.slug, 'nakayama-2027-07-10'));
    await db
      .update(raceDays)
      .set({ status: 'cancelled' })
      .where(eq(raceDays.slug, 'nakayama-2027-08-10'));

    const now = new Date('2027-03-01T00:00:00Z');
    const detail = await getVenue(db, 'nakayama', { now });
    expect(detail?.upcomingRaceDays.map((d) => ({ slug: d.slug, status: d.status }))).toEqual([
      { slug: 'nakayama-2027-06-10', status: 'on_sale' },
      { slug: 'nakayama-2027-08-10', status: 'cancelled' },
    ]);

    const spy = vi.spyOn(client, 'query');
    const list = await listVenues(db, { country: 'JP', now });
    expect(spy.mock.calls.length).toBe(1);
    spy.mockRestore();
    expect(list[0]?.raceCount).toBe(1);
  });
});

describe('item 18: deterministic slug tie-breakers for horses and jockeys', () => {
  it('keeps duplicate-name horses and jockeys sorted by slug after UPDATE', async () => {
    const beforeH = (await listHorses(db, { q: 'Same Name', sort: 'name' })).map((h) => h.slug);
    expect(beforeH).toEqual(['tie-horse-a', 'tie-horse-b']);
    await db.update(horses).set({ starts: 6 }).where(eq(horses.slug, 'tie-horse-a'));
    expect((await listHorses(db, { q: 'Same Name', sort: 'name' })).map((h) => h.slug)).toEqual([
      'tie-horse-a',
      'tie-horse-b',
    ]);
    expect((await listHorses(db, { q: 'Same Name', sort: 'wins' })).map((h) => h.slug)).toEqual([
      'tie-horse-a',
      'tie-horse-b',
    ]);
    expect((await listHorses(db, { q: 'Same Name', sort: 'year' })).map((h) => h.slug)).toEqual([
      'tie-horse-a',
      'tie-horse-b',
    ]);

    await db.update(jockeys).set({ noteEn: 'Updated.' }).where(eq(jockeys.slug, 'tie-jockey-a'));
    expect((await listJockeys(db, { q: 'Same Jockey' })).map((j) => j.slug)).toEqual([
      'tie-jockey-a',
      'tie-jockey-b',
    ]);
  });
});

describe('item 18: deterministic slug tie-breakers for venues', () => {
  it('keeps duplicate-name venues sorted by slug after UPDATE', async () => {
    await db.insert(venues).values([
      {
        slug: 'tie-venue-b',
        nameEn: 'Tie Venue',
        nameJa: null,
        country: 'US',
        region: 'KY',
        timezone: 'America/New_York',
        lat: 38,
        lng: -85,
        surface: ['dirt'],
        direction: 'left',
        disciplines: ['gallop'],
        organiser: 'US',
        status: 'active',
        circumferenceM: 1609,
        sourceUrl: 'https://example.com/vb',
      },
      {
        slug: 'tie-venue-a',
        nameEn: 'Tie Venue',
        nameJa: null,
        country: 'US',
        region: 'KY',
        timezone: 'America/New_York',
        lat: 38,
        lng: -85,
        surface: ['dirt'],
        direction: 'left',
        disciplines: ['gallop'],
        organiser: 'US',
        status: 'active',
        circumferenceM: 1609,
        sourceUrl: 'https://example.com/va',
      },
    ]);
    await db.update(venues).set({ region: 'Kentucky' }).where(eq(venues.slug, 'tie-venue-a'));
    expect((await listVenues(db, { q: 'Tie Venue' })).map((v) => v.slug)).toEqual([
      'tie-venue-a',
      'tie-venue-b',
    ]);
  });
});
