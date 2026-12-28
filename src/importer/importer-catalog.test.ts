import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import {
  horseJockeys,
  horseTitles,
  horses,
  jockeys,
  venueEventHorses,
  venueEvents,
} from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { importAll } from './plan';
import {
  EVENTS_HEADER,
  HORSES_HEADER,
  HORSE_JOCKEYS_HEADER,
  JOCKEYS_HEADER,
  TITLES_HEADER,
  seedMinimalSeason,
  writeFixtureFile,
} from './test-fixtures';

function seedCatalogEntities(dir: string): void {
  writeFixtureFile(
    dir,
    'horses.csv',
    [
      HORSES_HEADER,
      'deep-impact,Deep Impact,ディープインパクト,JP,2002,horse,14,12,,false,true,diamond,#1d4ed8,#facc15,https://en.wikipedia.org/wiki/Deep_Impact_(horse)',
      'active-star,Active Star,,US,2023,mare,5,4,2026-12-01,true,false,hoop,#0f766e,#ffffff,https://example.com/active-star',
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
      'tokyo,2005,2005-05-29,victory,"Derby win","ダービー制覇","Vô địch Derby","Deep Impact won the 2005 Japanese Derby.","2005年の日本ダービーを制しました。","Deep Impact vô địch Japanese Derby năm 2005.","Deep Impact won, clearly.\nSecond sentence.","ディープインパクトが勝利しました。2文目。","Deep Impact chiến thắng. Câu thứ hai.",true,deep-impact;active-star,https://en.wikipedia.org/wiki/Tokyo_Racecourse',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    dir,
    'venue-events-us.csv',
    [
      EVENTS_HEADER,
      'churchill-downs,1875,,founding,"First Derby","第1回ダービー","Kỳ Derby đầu tiên","Churchill Downs hosted its first Derby in 1875.","1875年に第1回ケンタッキーダービーが開催されました。","Churchill Downs tổ chức kỳ Derby đầu tiên năm 1875.","First Kentucky Derby was run.","第1回が開催されました。","Kỳ Derby đầu tiên diễn ra.",true,,https://en.wikipedia.org/wiki/Churchill_Downs',
    ].join('\n') + '\n',
  );
}

let db: Db;
let dir: string;

beforeEach(async () => {
  db = await createTestDb();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-import-catalog-'));
  seedMinimalSeason(dir);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('importAll catalog import and update', () => {
  it('imports sample horses, trilingual titles, jockeys, links, and JP+US venue events', async () => {
    seedCatalogEntities(dir);
    const first = await importAll(db, dir, { write: true });
    expect(first.ok).toBe(true);
    expect((await db.select().from(horses)).length).toBe(2);
    const [active] = await db.select().from(horses).where(eq(horses.slug, 'active-star'));
    expect(active?.recordAsOf).toBe('2026-12-01');
    const titles = await db.select().from(horseTitles);
    expect(titles).toHaveLength(1);
    expect(titles[0]!.titleJa).toBe('中央競馬クラシック三冠');
    expect(titles[0]!.titleVi).toBe('Tam quan Nhật Bản');
    expect((await db.select().from(jockeys)).length).toBe(1);
    expect((await db.select().from(horseJockeys)).length).toBe(1);
    const events = await db.select().from(venueEvents);
    expect(events).toHaveLength(2);
    const tokyoEvent = events.find((e) => e.titleEn === 'Derby win')!;
    expect(tokyoEvent.bodyEn).toContain('\nSecond sentence.');
    expect(tokyoEvent.summaryEn).toContain('2005 Japanese Derby');
    expect(tokyoEvent.titleVi).toBe('Vô địch Derby');
    expect((await db.select().from(venueEventHorses)).length).toBe(2);

    const second = await importAll(db, dir, { write: true });
    expect(second.ok).toBe(true);
    expect(second.files.every((f) => f.added === 0 && f.changed === 0 && f.missing.length === 0)).toBe(true);
  });

  it('updates horse titles and venue-event horse links consistently across check and import', async () => {
    seedCatalogEntities(dir);
    await importAll(db, dir, { write: true });

    writeFixtureFile(
      dir,
      'horse-titles.csv',
      [TITLES_HEADER, 'deep-impact,Japanese Triple Crown,日本クラシック三冠,Tam quan Nhật Bản,2005'].join('\n') + '\n',
    );
    writeFixtureFile(
      dir,
      'venue-events.csv',
      [
        EVENTS_HEADER,
        'tokyo,2005,2005-05-29,victory,"Derby win","ダービー制覇","Vô địch Derby","Deep Impact won the Derby convincingly.","日本ダービーを快勝しました。","Deep Impact vô địch Derby thuyết phục.","Deep Impact won, clearly.\nSecond sentence.","ディープインパクトが勝利しました。2文目。","Deep Impact chiến thắng. Câu thứ hai.",true,deep-impact,https://en.wikipedia.org/wiki/Tokyo_Racecourse',
      ].join('\n') + '\n',
    );

    const dry = await importAll(db, dir, { write: false });
    expect(dry.ok).toBe(true);
    expect(dry.files.find((f) => f.file === 'horse-titles.csv')?.changed).toBe(1);
    expect(dry.files.find((f) => f.file === 'venue-events.csv')?.changed).toBe(1);

    const third = await importAll(db, dir, { write: true });
    expect(third.ok).toBe(true);
    expect(third.files.find((f) => f.file === 'horse-titles.csv')?.changed).toBe(1);
    expect(third.files.find((f) => f.file === 'venue-events.csv')?.changed).toBe(1);
    expect((await db.select().from(venueEventHorses)).length).toBe(1);
  });
});

describe('importAll catalog validation and missing checks', () => {
  it('rejects cross-file duplicate events and active horses without record_as_of', async () => {
    seedCatalogEntities(dir);
    writeFixtureFile(
      dir,
      'venue-events-us.csv',
      [
        EVENTS_HEADER,
        'tokyo,2005,2005-05-29,victory,"Derby win","ダービー制覇","Vô địch Derby","Dup.","重複。","Trùng.","Dup.","重複。","Trùng.",false,,https://example.com/dup',
      ].join('\n') + '\n',
    );
    await expect(importAll(db, dir, { write: true })).rejects.toThrow(
      /venue-events-us\.csv dòng 2: trùng sự kiện/,
    );

    fs.rmSync(path.join(dir, 'venue-events-us.csv'));
    writeFixtureFile(
      dir,
      'horses.csv',
      [
        HORSES_HEADER,
        'active-missing-date,Active Horse,,JP,2023,horse,4,2,,true,false,spot,#1d4ed8,#ffffff,https://example.com/a',
      ].join('\n') + '\n',
    );
    await expect(importAll(db, dir, { write: true })).rejects.toThrow(/record_as_of/);
  });
});

describe('importAll catalog missing and country checks', () => {
  it('detects missing rows in venue-events-us.csv and enforces country per event file', async () => {
    writeFixtureFile(
      dir,
      'venue-events.csv',
      [
        EVENTS_HEADER,
        'tokyo,1933,,founding,"Opening","開場","Khai trương","Opened in 1933.","1933年開場。","Mở năm 1933.","Body.","本文。","Nội dung.",true,,https://example.com/tokyo',
      ].join('\n') + '\n',
    );
    writeFixtureFile(
      dir,
      'venue-events-us.csv',
      [
        EVENTS_HEADER,
        'churchill-downs,1875,,founding,"First Derby","第1回ダービー","Kỳ Derby đầu","First Derby in 1875.","1875年開催。","Tổ chức 1875.","Body.","本文。","Nội dung.",true,,https://example.com/cd',
      ].join('\n') + '\n',
    );
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);

    writeFixtureFile(dir, 'venue-events-us.csv', `${EVENTS_HEADER}\n`);
    const report = await importAll(db, dir, { write: true });
    expect(report.ok).toBe(false);
    expect(report.files.find((f) => f.file === 'venue-events-us.csv')?.missing).toEqual([
      'churchill-downs|1875|First Derby',
    ]);
    expect((await db.select().from(venueEvents)).length).toBe(2);

    fs.rmSync(path.join(dir, 'venue-events-us.csv'));
    const jpOnly = await importAll(db, dir, { write: true });
    expect(jpOnly.ok).toBe(true);
    expect(jpOnly.files.find((f) => f.file === 'venue-events.csv')?.missing).toEqual([]);

    writeFixtureFile(
      dir,
      'venue-events.csv',
      [
        EVENTS_HEADER,
        'churchill-downs,1875,,founding,"First Derby","第1回ダービー","Kỳ Derby đầu","First Derby in 1875.","1875年開催。","Tổ chức 1875.","Body.","本文。","Nội dung.",true,,https://example.com/cd',
      ].join('\n') + '\n',
    );
    await expect(importAll(db, dir, { write: true })).rejects.toThrow(/thuộc US, cần JP/);
  });
});
