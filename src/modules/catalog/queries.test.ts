import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { createTestDb } from '@/db/testing';
import { importAll } from '@/importer/plan';
import {
  getHorse,
  getJockey,
  getVenue,
  listHorses,
  listJockeys,
  listVenues,
} from './index';

function writeFile(root: string, rel: string, content: string): void {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}

function seedCatalogVenuesAndRaces(dir: string): void {
  writeFile(
    dir,
    'venues.csv',
    [
      'slug,name_en,name_ja,country,region,timezone,lat,lng,surface,direction,discipline,organiser,status,circumference_m,source_url',
      'nakayama,Nakayama Racecourse,中山競馬場,JP,Chiba,Asia/Tokyo,35.72556,139.9625,dirt;turf,right,gallop,JRA,active,1840,https://japanracing.jp/nakayama',
      'churchill-downs,Churchill Downs,,US,Kentucky,America/Kentucky/Louisville,38.20294,-85.77003,dirt;turf,left,gallop,US,active,1609,https://www.kentuckyderby.com',
      'meadowlands,Meadowlands Racetrack,メドウランズ競馬場,US,New Jersey,America/New_York,40.8175,-74.0725,dirt;turf,left,gallop;harness,US,active,1609,https://playmeadowlands.com',
    ].join('\n') + '\n',
  );
  writeFile(
    dir,
    'seasons/2027/jra-graded.csv',
    [
      'slug,name_en,name_ja,venue_slug,on_date,date_status,grade,pending_grade,surface,distance_m,obstacle,start_local,source_url',
      'arima-kinen,Arima Kinen,有馬記念,nakayama,2027-12-26,confirmed,G1,,turf,2500,false,,https://jra.jp/2027',
    ].join('\n') + '\n',
  );
}

function seedCatalogFixtures(dir: string): void {
  seedCatalogVenuesAndRaces(dir);
  writeFile(
    dir,
    'horses.csv',
    [
      'slug,name,name_ja,country,foaled_year,sex,starts,wins,record_as_of,active,legend,silk_pattern,silk_color_a,silk_color_b,source_url',
      'deep-impact,Deep Impact,ディープインパクト,JP,2002,horse,14,12,,false,true,diamond,#1d4ed8,#facc15,https://en.wikipedia.org/wiki/Deep_Impact_(horse)',
      'orfevre,Orfevre,オルフェーヴル,JP,2008,horse,21,12,,false,true,chevron,#b91c1c,#facc15,https://en.wikipedia.org/wiki/Orfevre',
      'secretariat,Secretariat,,US,1970,horse,21,16,,false,true,hoop,#1d4ed8,#ffffff,https://en.wikipedia.org/wiki/Secretariat_(horse)',
      'young-star,Young Star,,JP,2024,mare,4,3,2026-12-01,true,false,spot,#065f46,#ffffff,https://example.com/young-star',
    ].join('\n') + '\n',
  );
  writeFile(
    dir,
    'horse-titles.csv',
    [
      'horse_slug,title_en,title_ja,title_vi,year',
      'deep-impact,Japanese Triple Crown,中央競馬クラシック三冠,Tam quan Nhật Bản,2005',
    ].join('\n') + '\n',
  );
  writeFile(
    dir,
    'jockeys.csv',
    [
      'slug,name,name_ja,country,note_en,note_ja,note_vi,source_url',
      'yutaka-take,Yutaka Take,武豊,JP,"Legend jockey.","名手。","Nài huyền thoại.",https://en.wikipedia.org/wiki/Yutaka_Take',
      'ron-turcotte,Ron Turcotte,,US,"Rode Secretariat.","セクレタリアト騎乗。","Cưỡi Secretariat.",https://en.wikipedia.org/wiki/Ron_Turcotte',
    ].join('\n') + '\n',
  );
  writeFile(
    dir,
    'horse-jockeys.csv',
    ['horse_slug,jockey_slug', 'deep-impact,yutaka-take', 'secretariat,ron-turcotte'].join('\n') + '\n',
  );
  writeFile(
    dir,
    'venue-events.csv',
    [
      'venue_slug,year,on_date,kind,title_en,title_ja,title_vi,summary_en,summary_ja,summary_vi,body_en,body_ja,body_vi,featured,horse_slugs,source_url',
      'nakayama,2006,2006-12-24,victory,"Deep Impact finale","有馬記念ラストラン","Trận chia tay","Won the 2006 Arima Kinen finale.","2006年の有馬記念を勝利しました。","Thắng chung kết Arima Kinen 2006.","Won the Arima Kinen.","有馬記念を勝利。","Thắng Arima Kinen.",true,deep-impact,https://en.wikipedia.org/wiki/Nakayama_Racecourse',
      'nakayama,1907,,founding,"Matsudo precursor","前身創設","Tiền thân","Founded in Matsudo in 1907.","1907年に松戸に創設されました。","Thành lập tại Matsudo năm 1907.","Founded in Matsudo.","松戸に創設。","Thành lập tại Matsudo.",true,,https://en.wikipedia.org/wiki/Nakayama_Racecourse',
      'nakayama,1956,,founding,"First Grand Prix","第1回中山グランプリ","Giải đầu tiên","First Grand Prix ran in 1956.","1956年に初回が開催されました。","Kỳ đầu tiên diễn ra năm 1956.","First running.","初回開催。","Kỳ đầu tiên.",false,,https://en.wikipedia.org/wiki/Nakayama_Racecourse',
    ].join('\n') + '\n',
  );
}

let db: Db;
let dir: string;

beforeEach(async () => {
  db = await createTestDb();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-catalog-'));
  seedCatalogFixtures(dir);
  const report = await importAll(db, dir, { write: true });
  expect(report.ok).toBe(true);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('catalog venue queries', () => {
  it('lists venues with optional country filter, disciplines, and race counts', async () => {
    const all = await listVenues(db);
    expect(all).toHaveLength(3);
    const meadowlands = all.find((v) => v.slug === 'meadowlands');
    expect(meadowlands).toMatchObject({ discipline: 'gallop', disciplines: ['gallop', 'harness'] });
    const jp = await listVenues(db, { country: 'JP' });
    expect(jp).toHaveLength(1);
    expect(jp[0]!.slug).toBe('nakayama');
    expect(jp[0]!.surface).toEqual(['dirt', 'turf']);
    expect(jp[0]!.discipline).toBe('gallop');
    expect(jp[0]!.disciplines).toEqual(['gallop']);
    expect(jp[0]!.raceCount).toBe(1);
  });

  it('returns venue events sorted ascending by year with linked horses and disciplines', async () => {
    expect(await getVenue(db, 'khong-co')).toBeNull();
    const venue = await getVenue(db, 'nakayama');
    expect(venue!.discipline).toBe('gallop');
    expect(venue!.disciplines).toEqual(['gallop']);
    expect(venue!.events.map((e) => e.year)).toEqual([1907, 1956, 2006]);
    expect(venue!.events[2]!.horses.map((h) => h.slug)).toEqual(['deep-impact']);
    expect(venue!.stands).toHaveLength(4);

    const dual = await getVenue(db, 'meadowlands');
    expect(dual!.discipline).toBe('gallop');
    expect(dual!.disciplines).toEqual(['gallop', 'harness']);
  });
});

describe('catalog horse and jockey queries', () => {
  it('filters and sorts horses safely with escaped search', async () => {
    const jpLegends = await listHorses(db, { country: 'JP', legend: true, sort: 'year' });
    expect(jpLegends.map((h) => h.slug)).toEqual(['orfevre', 'deep-impact']);
    expect((await listHorses(db, { sort: 'wins' }))[0]!.slug).toBe('secretariat');
    expect((await listHorses(db, { sort: 'name' })).map((h) => h.slug)).toEqual([
      'deep-impact',
      'orfevre',
      'secretariat',
      'young-star',
    ]);
    expect(await listHorses(db, { q: '100%', sort: 'name' })).toEqual([]);
    expect((await listHorses(db, { q: 'ディープ', sort: 'name' })).map((h) => h.slug)).toEqual([
      'deep-impact',
    ]);
  });

  it('gets horse details with titles, jockeys, and events, or null when missing', async () => {
    expect(await getHorse(db, 'khong-co')).toBeNull();
    const horse = await getHorse(db, 'deep-impact');
    expect(horse!.titles).toEqual([
      {
        titleEn: 'Japanese Triple Crown',
        titleJa: '中央競馬クラシック三冠',
        titleVi: 'Tam quan Nhật Bản',
        year: 2005,
      },
    ]);
    expect(horse!.jockeys.map((j) => j.slug)).toEqual(['yutaka-take']);
    expect(horse!.events.map((e) => e.year)).toEqual([2006]);
    expect(horse!.events[0]!.summaryEn).toBe('Won the 2006 Arima Kinen finale.');
  });

  it('lists and gets jockeys with horses and escaped search', async () => {
    expect(await getJockey(db, 'khong-co')).toBeNull();
    const jp = await listJockeys(db, { country: 'JP', q: '武' });
    expect(jp.map((j) => j.slug)).toEqual(['yutaka-take']);
    expect(await listJockeys(db, { q: 'yutaka_take' })).toEqual([]);

    const take = await getJockey(db, 'yutaka-take');
    expect(take!.horses.map((h) => h.slug)).toEqual(['deep-impact']);
  });
});
