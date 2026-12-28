import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import * as schema from '@/db/schema';
import { venueEvents, venues, races } from '@/db/schema';
import { importAll } from '@/importer/plan';
import {
  getHorse,
  getJockey,
  getVenue,
  listHorses,
  listJockeys,
  listVenues,
} from './catalog';
import { getRaceDay, listFeaturedRaceDays, listRaces, projectSeason } from './race-days';

const VENUES_HEADER =
  'slug,name_en,name_ja,country,region,timezone,lat,lng,surface,direction,discipline,organiser,status,circumference_m,source_url';
const RACES_HEADER =
  'slug,name_en,name_ja,venue_slug,on_date,date_status,grade,pending_grade,surface,distance_m,obstacle,start_local,source_url';
const HORSES_HEADER =
  'slug,name,name_ja,country,foaled_year,sex,starts,wins,record_as_of,active,legend,silk_pattern,silk_color_a,silk_color_b,source_url';
const TITLES_HEADER = 'horse_slug,title_en,title_ja,title_vi,year';
const JOCKEYS_HEADER = 'slug,name,name_ja,country,note_en,note_ja,note_vi,source_url';
const HORSE_JOCKEYS_HEADER = 'horse_slug,jockey_slug';
const EVENTS_HEADER =
  'venue_slug,year,on_date,kind,title_en,title_ja,title_vi,summary_en,summary_ja,summary_vi,body_en,body_ja,body_vi,featured,horse_slugs,source_url';

function writeFile(root: string, rel: string, content: string): void {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}

function dateIn2027(dayOffset: number): string {
  const d = new Date(Date.UTC(2027, 0, 1 + (dayOffset % 364)));
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function generateScaleDataset(dir: string) {
  const jpSlugs = ['tokyo', 'nakayama'];
  const usSlugs = ['churchill-downs', 'belmont-park'];
  const surfaceMix = ['dirt', 'turf', 'synthetic', 'dirt;turf', 'dirt;turf;synthetic'];

  const venueRows: string[] = [
    'tokyo,Tokyo Racecourse,東京競馬場,JP,Tokyo,Asia/Tokyo,35.6625,139.485,dirt;turf,left,gallop,JRA,active,2083,https://japanracing.jp/tokyo',
    'nakayama,Nakayama Racecourse,中山競馬場,JP,Chiba,Asia/Tokyo,35.72556,139.9625,dirt;turf,right,gallop,JRA,active,1840,https://japanracing.jp/nakayama',
    'churchill-downs,Churchill Downs,,US,Kentucky,America/Kentucky/Louisville,38.20294,-85.77003,dirt;turf,left,gallop,US,active,1609,https://www.kentuckyderby.com',
    'belmont-park,Belmont Park,,US,New York,America/New_York,40.715,-73.72278,dirt;turf,left,gallop,US,active,2414,https://www.nyra.com',
  ];

  // 25 JP venues total (2 anchors + 23 synthetic)
  for (let i = 3; i <= 25; i++) {
    const slug = `jp-track-${i}`;
    jpSlugs.push(slug);
    const org = i <= 10 ? 'JRA' : 'NAR';
    const surf = org === 'JRA' ? 'dirt;turf' : 'dirt';
    venueRows.push(
      `${slug},JP Track ${i},日本競馬場${i},JP,Region ${i},Asia/Tokyo,35.5,139.5,${surf},right,gallop,${org},active,1600,https://example.com/${slug}`,
    );
  }
  // 131 US venues total (2 anchors + 129 synthetic)
  for (let i = 3; i <= 131; i++) {
    const slug = `us-track-${i}`;
    usSlugs.push(slug);
    const surf = surfaceMix[i % surfaceMix.length]!;
    venueRows.push(
      `${slug},US Track ${i},,US,State ${(i % 20) + 1},America/New_York,38.0,-90.0,${surf},left,gallop,US,active,1609,https://example.com/${slug}`,
    );
  }
  writeFile(dir, 'venues.csv', `${VENUES_HEADER}\n${venueRows.join('\n')}\n`);

  const jraGraded: string[] = [
    'tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/2027',
    'arima-kinen,Arima Kinen,有馬記念,nakayama,2027-12-26,confirmed,G1,,turf,2500,false,15:40,https://jra.jp/2027',
  ];
  for (let i = 3; i <= 141; i++) {
    const v = jpSlugs[i % 10]!;
    const grade = i % 10 === 0 ? 'G1' : i % 3 === 0 ? 'G2' : 'G3';
    const surf = i % 17 === 0 ? 'jump' : i % 4 === 0 ? 'dirt' : 'turf';
    const obstacle = surf === 'jump';
    jraGraded.push(
      `jra-g-${i},JRA Graded ${i},JRA重賞${i},${v},${dateIn2027(i * 2)},confirmed,${grade},,${surf},1800,${obstacle},15:30,https://jra.jp/2027`,
    );
  }
  writeFile(dir, 'seasons/2027/jra-graded.csv', `${RACES_HEADER}\n${jraGraded.join('\n')}\n`);

  const jraListed: string[] = [];
  for (let i = 1; i <= 62; i++) {
    const v = jpSlugs[i % 10]!;
    jraListed.push(
      `jra-l-${i},JRA Listed ${i},JRAリステッド${i},${v},${dateIn2027(i * 5 + 1)},${i % 2 === 0 ? 'confirmed' : 'tentative'},L,,turf,1600,false,,https://jra.jp/2027`,
    );
  }
  writeFile(dir, 'seasons/2027/jra-listed.csv', `${RACES_HEADER}\n${jraListed.join('\n')}\n`);

  const narDirt: string[] = [];
  for (let i = 1; i <= 46; i++) {
    const v = jpSlugs[10 + (i % 15)]!;
    const grade = i % 4 === 0 ? 'G1' : i % 3 === 0 ? 'G2' : 'G3';
    narDirt.push(
      `nar-${i},NAR Dirt ${i},地方ダート${i},${v},${dateIn2027(i * 7)},confirmed,${grade},,dirt,2000,false,20:00,https://example.com/nar`,
    );
  }
  writeFile(dir, 'seasons/2027/nar-dirt.csv', `${RACES_HEADER}\n${narDirt.join('\n')}\n`);

  const usGraded: string[] = [
    'kentucky-derby,Kentucky Derby,,churchill-downs,2027-05-01,confirmed,G1,,dirt,2012,false,18:57,https://www.kentuckyderby.com/tickets/2027/',
    'belmont-stakes,Belmont Stakes,,belmont-park,2027-06-05,confirmed,G1,,dirt,2414,false,18:40,https://www.nyra.com',
  ];
  for (let i = 3; i <= 300; i++) {
    const v = usSlugs[i % usSlugs.length]!;
    const grade = i % 10 === 0 ? 'G1' : i % 3 === 0 ? 'G2' : 'G3';
    const surf = i % 5 === 0 ? 'synthetic' : i % 2 === 0 ? 'turf' : 'dirt';
    usGraded.push(
      `us-g-${i},US Graded ${i},,${v},${dateIn2027(i)},confirmed,${grade},,${surf},1800,false,17:00,https://example.com/us-g`,
    );
  }
  writeFile(dir, 'seasons/2027/us-graded.csv', `${RACES_HEADER}\n${usGraded.join('\n')}\n`);

  const usListed: string[] = [];
  for (let i = 1; i <= 316; i++) {
    const v = usSlugs[i % usSlugs.length]!;
    const surf = i % 4 === 0 ? 'synthetic' : i % 2 === 0 ? 'turf' : 'dirt';
    usListed.push(
      `us-l-${i},US Listed ${i},,${v},${dateIn2027(i + 15)},confirmed,L,,${surf},1600,false,,https://example.com/us-l`,
    );
  }
  writeFile(dir, 'seasons/2027/us-listed.csv', `${RACES_HEADER}\n${usListed.join('\n')}\n`);

  // Horses, titles, jockeys, links
  const horseRows: string[] = [];
  const horseSlugs: string[] = [];
  for (let i = 1; i <= 20; i++) {
    const slug = `horse-${i}`;
    horseSlugs.push(slug);
    const active = i > 15;
    const recordAsOf = active ? '2026-12-01' : '';
    const country = i % 2 === 0 ? 'JP' : 'US';
    horseRows.push(
      `${slug},Horse ${i},ホース${i},${country},${1990 + i},horse,15,${Math.min(12, i)},${recordAsOf},${active},${!active},diamond,#14553A,#FFFFFF,https://example.com/${slug}`,
    );
  }
  writeFile(dir, 'horses.csv', `${HORSES_HEADER}\n${horseRows.join('\n')}\n`);

  const titleRows: string[] = [];
  for (let i = 1; i <= 30; i++) {
    const h = horseSlugs[(i - 1) % horseSlugs.length]!;
    titleRows.push(`${h},Title ${i},タイトル${i},Danh hiệu ${i},${2000 + (i % 25)}`);
  }
  writeFile(dir, 'horse-titles.csv', `${TITLES_HEADER}\n${titleRows.join('\n')}\n`);

  const jockeyRows: string[] = [];
  const jockeySlugs: string[] = [];
  for (let i = 1; i <= 10; i++) {
    const slug = `jockey-${i}`;
    jockeySlugs.push(slug);
    const country = i % 2 === 0 ? 'JP' : 'US';
    jockeyRows.push(
      `${slug},Jockey ${i},騎手${i},${country},Note EN.,紹介文です。,Ghi chú VI.,https://example.com/${slug}`,
    );
  }
  writeFile(dir, 'jockeys.csv', `${JOCKEYS_HEADER}\n${jockeyRows.join('\n')}\n`);

  const linkRows = horseSlugs.map((h, idx) => `${h},${jockeySlugs[idx % jockeySlugs.length]!}`);
  writeFile(dir, 'horse-jockeys.csv', `${HORSE_JOCKEYS_HEADER}\n${linkRows.join('\n')}\n`);

  // 700 venue events: 300 JP + 400 US (tokyo & churchill-downs each get 25 linked events)
  const kinds = ['founding', 'record', 'victory', 'shock', 'building'] as const;
  const jpEvents: string[] = [];
  for (let i = 1; i <= 300; i++) {
    const v = i <= 25 ? 'tokyo' : jpSlugs[i % jpSlugs.length]!;
    const h = i <= 30 ? horseSlugs[i % horseSlugs.length]! : '';
    const year = 1920 + (i % 105);
    jpEvents.push(
      `${v},${year},,${kinds[i % kinds.length]!},JP Event ${i},日本イベント${i},Sự kiện JP ${i},Summary EN ${i}.,要約${i}です。,Tóm tắt VI ${i}.,Body EN ${i}.,本文${i}です。,Nội dung VI ${i}.,${i % 10 === 0},${h},https://example.com/jp-event-${i}`,
    );
  }
  writeFile(dir, 'venue-events.csv', `${EVENTS_HEADER}\n${jpEvents.join('\n')}\n`);

  const usEvents: string[] = [];
  for (let i = 1; i <= 400; i++) {
    const v = i <= 25 ? 'churchill-downs' : usSlugs[i % usSlugs.length]!;
    const h = i <= 30 ? horseSlugs[i % horseSlugs.length]! : '';
    const year = 1875 + (i % 150);
    usEvents.push(
      `${v},${year},,${kinds[i % kinds.length]!},US Event ${i},米国イベント${i},Sự kiện US ${i},Summary EN ${i}.,要約${i}です。,Tóm tắt VI ${i}.,Body EN ${i}.,本文${i}です。,Nội dung VI ${i}.,${i % 10 === 0},${h},https://example.com/us-event-${i}`,
    );
  }
  writeFile(dir, 'venue-events-us.csv', `${EVENTS_HEADER}\n${usEvents.join('\n')}\n`);
}

const MIGRATIONS_FOLDER = path.resolve(import.meta.dirname, '../../drizzle');

async function measure<T>(
  counter: { count: number },
  fn: () => Promise<T>,
): Promise<{ result: T; queries: number; ms: number }> {
  counter.count = 0;
  const start = performance.now();
  const result = await fn();
  const ms = performance.now() - start;
  return { result, queries: counter.count, ms };
}

describe('full-scale dataset performance and query counts (156 venues, 865 races, 700 events)', () => {
  let db: Db;
  let client: PGlite;
  const counter = { count: 0 };
  let dir: string;
  let importQueries = 0;
  let planQueries = 0;

  beforeAll(async () => {
    client = new PGlite();
    const pgliteDb = drizzle(client, {
      schema,
      casing: 'snake_case',
      logger: {
        logQuery() {
          counter.count++;
        },
      },
    });
    await migrate(pgliteDb, { migrationsFolder: MIGRATIONS_FOLDER });
    db = pgliteDb as unknown as Db;

    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-scale-'));
    generateScaleDataset(dir);

    const imp = await measure(counter, () => importAll(db, dir, { write: true }));
    expect(imp.result.ok).toBe(true);
    importQueries = imp.queries;

    const plan = await measure(counter, () => importAll(db, dir, { write: false }));
    expect(plan.result.ok).toBe(true);
    expect(plan.result.files.every((f) => f.added === 0 && f.changed === 0)).toBe(true);
    planQueries = plan.queries;
  }, 60_000);

  afterAll(async () => {
    fs.rmSync(dir, { recursive: true, force: true });
    await client.close();
  });

  it('imports exact full-scale counts with batched SQL (no per-row loops)', async () => {
    expect((await db.select({ id: venues.id }).from(venues)).length).toBe(156);
    expect((await db.select({ id: races.id }).from(races)).length).toBe(865);
    expect((await db.select({ id: venueEvents.id }).from(venueEvents)).length).toBe(700);

    // 156 venues + 865 races + 700 events must run in O(1) batches, not 1700+ statements
    expect(importQueries).toBeGreaterThan(0);
    expect(importQueries).toBeLessThanOrEqual(75);
    expect(planQueries).toBeGreaterThan(0);
    expect(planQueries).toBeLessThanOrEqual(25);
  });

  it('executes season and catalog read queries without N+1 loops', async () => {
    const now = new Date('2027-01-01T00:00:00Z');

    const rAll = await measure(counter, () => listRaces(db, { page: 1 }, { now }));
    expect(rAll.result.total).toBe(865);
    expect(rAll.queries).toBeGreaterThan(0);
    expect(rAll.queries).toBeLessThanOrEqual(2);
    expect(rAll.ms).toBeLessThan(500);

    const rFiltered = await measure(counter, () =>
      listRaces(db, { country: 'US', surface: 'synthetic', grade: 'G3', q: 'US', page: 2 }, { now }),
    );
    expect(rFiltered.queries).toBeGreaterThan(0);
    expect(rFiltered.queries).toBeLessThanOrEqual(2);
    expect(rFiltered.ms).toBeLessThan(500);

    const rFeatured = await measure(counter, () => listFeaturedRaceDays(db, { now }));
    expect(rFeatured.result).toHaveLength(4);
    expect(rFeatured.queries).toBeGreaterThan(0);
    expect(rFeatured.queries).toBeLessThanOrEqual(2);
    expect(rFeatured.ms).toBeLessThan(500);

    const rDay = await measure(counter, () => getRaceDay(db, 'tokyo-2027-05-30'));
    expect(rDay.result?.venue.slug).toBe('tokyo');
    expect(rDay.queries).toBeGreaterThan(0);
    expect(rDay.queries).toBeLessThanOrEqual(3);
    expect(rDay.ms).toBeLessThan(500);

    const rVenues = await measure(counter, () => listVenues(db));
    expect(rVenues.result).toHaveLength(156);
    expect(rVenues.queries).toBe(1);
    expect(rVenues.ms).toBeLessThan(500);

    const rVenue = await measure(counter, () => getVenue(db, 'tokyo', { now }));
    expect(rVenue.result?.events.length).toBeGreaterThanOrEqual(25);
    expect(rVenue.queries).toBeGreaterThan(0);
    expect(rVenue.queries).toBeLessThanOrEqual(5);
    expect(rVenue.ms).toBeLessThan(500);

    const rHorses = await measure(counter, () => listHorses(db, { sort: 'wins' }));
    expect(rHorses.result).toHaveLength(20);
    expect(rHorses.queries).toBe(1);
    expect(rHorses.ms).toBeLessThan(500);

    const rHorse = await measure(counter, () => getHorse(db, 'horse-1'));
    expect(rHorse.result?.titles.length).toBeGreaterThan(0);
    expect(rHorse.queries).toBeGreaterThan(0);
    expect(rHorse.queries).toBeLessThanOrEqual(4);
    expect(rHorse.ms).toBeLessThan(500);

    const rJockeys = await measure(counter, () => listJockeys(db));
    expect(rJockeys.result).toHaveLength(10);
    expect(rJockeys.queries).toBe(1);
    expect(rJockeys.ms).toBeLessThan(500);

    const rJockey = await measure(counter, () => getJockey(db, 'jockey-1'));
    expect(rJockey.result?.horses.length).toBeGreaterThan(0);
    expect(rJockey.queries).toBeGreaterThan(0);
    expect(rJockey.queries).toBeLessThanOrEqual(2);
    expect(rJockey.ms).toBeLessThan(500);
  });

  it('projects 865 races to the next season in bounded batched queries', async () => {
    const proj = await measure(counter, () => projectSeason(db, 2027, 2028));
    expect(proj.result.created).toBe(865);
    expect(proj.queries).toBeGreaterThan(0);
    expect(proj.queries).toBeLessThanOrEqual(40);
  }, 30_000);
});
