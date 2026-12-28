import { spawn } from 'node:child_process';
import path from 'node:path';
import type { Db } from '@/db/client';
import {
  horseJockeys,
  horseTitles,
  horses,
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
import {
  EVENTS_HEADER,
  HORSES_HEADER,
  HORSE_JOCKEYS_HEADER,
  JOCKEYS_HEADER,
  RACES_HEADER,
  TITLES_HEADER,
  VENUES_HEADER,
  writeFixtureFile,
} from './test-fixtures';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

export function requireTestDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL?.trim();
  const usage =
    'TEST_DATABASE_URL is required for PostgreSQL tests ' +
    '(e.g. TEST_DATABASE_URL=postgres://royal:royal@127.0.0.1:5434/royal npm run test:pg)';
  if (!url) throw new Error(usage);
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Invalid TEST_DATABASE_URL "${url}". ${usage}`);
  }
  if (
    (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') ||
    parsed.hostname.length === 0
  ) {
    throw new Error(`Invalid TEST_DATABASE_URL "${url}". ${usage}`);
  }
  return url;
}

function seedPgVenuesAndSeasons(dir: string): void {
  writeFixtureFile(
    dir,
    'venues.csv',
    [
      VENUES_HEADER,
      'tokyo,Tokyo Racecourse,東京競馬場,JP,Tokyo,Asia/Tokyo,35.6625,139.485,dirt;turf,left,gallop,JRA,active,2083,https://japanracing.jp/tokyo',
      'nakayama,Nakayama Racecourse,中山競馬場,JP,Chiba,Asia/Tokyo,35.72556,139.9625,dirt;turf,right,gallop,JRA,active,1840,https://japanracing.jp/nakayama',
      'turfway-park,Turfway Park,,US,Kentucky,America/Kentucky/Louisville,39.008,-84.633,dirt;turf;synthetic,left,gallop,US,active,1609,https://example.com/turfway',
      'churchill-downs,Churchill Downs,,US,Kentucky,America/Kentucky/Louisville,38.20294,-85.77003,dirt;turf,left,gallop,US,active,1609,https://www.kentuckyderby.com',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    dir,
    'seasons/2027/jra-graded.csv',
    [
      RACES_HEADER,
      'tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/2027',
      'arima-kinen,Arima Kinen,有馬記念,nakayama,2027-12-26,confirmed,G1,,turf,2500,false,15:40,https://jra.jp/2027',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    dir,
    'seasons/2027/us-graded.csv',
    [
      RACES_HEADER,
      'kentucky-derby,Kentucky Derby,,churchill-downs,2027-05-01,confirmed,G1,,dirt,2012,false,18:57,https://www.kentuckyderby.com/tickets/2027/',
      'jeff-ruby-steaks,Jeff Ruby Steaks,,turfway-park,2027-03-20,confirmed,G3,,synthetic,1811,false,,https://example.com/jeff-ruby',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    dir,
    'seasons/2027/us-listed.csv',
    [
      RACES_HEADER,
      'winter-synthetic-stakes,Winter Synthetic Stakes,,turfway-park,2027-02-14,tentative,L,,synthetic,1609,false,,https://example.com/winter-synthetic',
    ].join('\n') + '\n',
  );
}

function seedPgCatalog(dir: string): void {
  writeFixtureFile(
    dir,
    'horses.csv',
    [
      HORSES_HEADER,
      'deep-impact,Deep Impact,ディープインパクト,JP,2002,horse,14,12,,false,true,diamond,#1d4ed8,#facc15,https://en.wikipedia.org/wiki/Deep_Impact_(horse)',
      'active-star,Active Star,,US,2023,mare,5,4,2026-12-01,true,false,hoop,#14553a,#ffffff,https://example.com/active-star',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    dir,
    'horse-titles.csv',
    [TITLES_HEADER, 'deep-impact,Japanese Triple Crown,中央競馬クラシック三冠,Tam quan Nhật Bản,2005'].join('\n') + '\n',
  );
  writeFixtureFile(
    dir,
    'jockeys.csv',
    [
      JOCKEYS_HEADER,
      'yutaka-take,Yutaka Take,武豊,JP,"Record-breaking rider.","記録を打ち立てた名手。","Tay nài phá nhiều kỷ lục.",https://en.wikipedia.org/wiki/Yutaka_Take',
    ].join('\n') + '\n',
  );
  writeFixtureFile(dir, 'horse-jockeys.csv', [HORSE_JOCKEYS_HEADER, 'deep-impact,yutaka-take'].join('\n') + '\n');
  writeFixtureFile(
    dir,
    'venue-events.csv',
    [
      EVENTS_HEADER,
      'tokyo,1933,,founding,"Opening day","開場","Khai trương","Tokyo Racecourse opened in 1933.","1933年に開場しました。","Trường đua Tokyo mở năm 1933.","Tokyo Racecourse opened in Fuchu.","府中に開場しました。","Khai trương tại Fuchu.",true,deep-impact,https://en.wikipedia.org/wiki/Tokyo_Racecourse',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    dir,
    'venue-events-us.csv',
    [
      EVENTS_HEADER,
      'churchill-downs,1875,,founding,"First Derby","第1回ダービー","Kỳ Derby đầu","First Derby ran in 1875.","1875年に第1回が開催されました。","Kỳ đầu diễn ra năm 1875.","Churchill Downs opened with the Derby.","ダービーと共に開場しました。","Khai trương cùng Derby.",true,active-star,https://en.wikipedia.org/wiki/Churchill_Downs',
    ].join('\n') + '\n',
  );
}

export function seedPgFixtureDir(dir: string): void {
  seedPgVenuesAndSeasons(dir);
  seedPgCatalog(dir);
}

export function runImportProcess(
  databaseUrl: string,
  dir: string,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      ['--import', './scripts/ts-loader.mjs', 'src/importer/cli.ts', 'import', '--dir', dir],
      {
        cwd: REPO_ROOT,
        env: { ...process.env, DATABASE_URL: databaseUrl },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

export async function countAllTables(db: Db) {
  return {
    venues: (await db.select({ id: venues.id }).from(venues)).length,
    stands: (await db.select({ id: stands.id }).from(stands)).length,
    raceDays: (await db.select({ id: raceDays.id }).from(raceDays)).length,
    raceDayStands: (await db.select({ id: raceDayStands.id }).from(raceDayStands)).length,
    raceSeries: (await db.select({ id: raceSeries.id }).from(raceSeries)).length,
    races: (await db.select({ id: races.id }).from(races)).length,
    horses: (await db.select({ id: horses.id }).from(horses)).length,
    horseTitles: (await db.select({ id: horseTitles.id }).from(horseTitles)).length,
    jockeys: (await db.select({ id: jockeys.id }).from(jockeys)).length,
    horseJockeys: (await db.select({ horseId: horseJockeys.horseId }).from(horseJockeys)).length,
    venueEvents: (await db.select({ id: venueEvents.id }).from(venueEvents)).length,
    venueEventHorses: (await db.select({ eventId: venueEventHorses.eventId }).from(venueEventHorses)).length,
    imports: (await db.select({ id: imports.id }).from(imports)).length,
  };
}
