import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { horses, jockeys, raceDays, users, venueEvents, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import {
  createAdminHorse,
  createAdminVenueEvent,
  updateAdminHorse,
  updateAdminJockey,
  updateAdminVenue,
} from '@/modules/admin';
import type { Viewer } from '@/modules/identity';
import { formatReport, parseImportCliFlags } from './cli';
import { loadImportDir } from './load';
import { runImportDryRunInTx } from './orchestrate';
import { importAll } from './plan';
import {
  EVENTS_HEADER,
  HORSES_HEADER,
  JOCKEYS_HEADER,
  RACES_HEADER,
  VENUES_HEADER,
  writeFixtureFile,
} from './test-fixtures';

const SERIES_HEADER = 'slug,featured_rank,date_rule,anchor_slug,source_url';

let db: Db;
let dir: string;
let admin: Viewer;

async function seedAdmin(database: Db): Promise<Viewer> {
  const id = 'admin-keep-existing-1';
  await database.insert(users).values({
    id,
    name: 'Admin User',
    email: 'admin-keep@example.com',
    emailVerified: true,
    role: 'admin',
    locale: 'en',
  });
  return {
    id,
    name: 'Admin User',
    email: 'admin-keep@example.com',
    emailVerified: true,
    role: 'admin',
    locale: 'en',
  };
}

function seedBaseCsvs(root: string, opts?: { horseTwoWins?: number; nakayamaRegion?: string }): void {
  const wins = opts?.horseTwoWins ?? 5;
  const region = opts?.nakayamaRegion ?? 'Chiba';
  writeFixtureFile(
    root,
    'venues.csv',
    [
      VENUES_HEADER,
      'tokyo,Tokyo Racecourse,東京競馬場,JP,Tokyo,Asia/Tokyo,35.6625,139.485,dirt;turf,left,gallop,JRA,active,2083,https://japanracing.jp/tokyo',
      `nakayama,Nakayama Racecourse,中山競馬場,JP,${region},Asia/Tokyo,35.72556,139.9625,dirt;turf,right,gallop,JRA,active,1840,https://japanracing.jp/nakayama`,
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    root,
    'horses.csv',
    [
      HORSES_HEADER,
      'alpha-horse,Alpha Horse,アルファホース,JP,2020,horse,10,6,2026-12-01,true,false,chevron,#112233,#ffffff,https://jra.jp/h1',
      `beta-horse,Beta Horse,ベータホース,JP,2021,mare,9,${wins},2026-12-01,true,false,hoop,#aa0000,#ffffff,https://jra.jp/h2`,
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    root,
    'jockeys.csv',
    [
      JOCKEYS_HEADER,
      'yutaka-take,Yutaka Take,武豊,JP,Veteran rider,ベテラン騎手,Kỵ sĩ kỳ cựu,https://jra.jp/j1',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    root,
    'venue-events.csv',
    [
      EVENTS_HEADER,
      'tokyo,1933,1933-11-26,founding,Tokyo Opening,東京開場,Khai trương Tokyo,Opened,開場,Mở cửa,Opening body,開場本文,Nội dung,true,alpha-horse,https://jra.jp/e1',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    root,
    'seasons/2027/jra-graded.csv',
    [
      RACES_HEADER,
      'fairy-stakes,Fairy Stakes,フェアリーS,nakayama,2027-01-10,confirmed,G3,,turf,1600,false,,https://jra.jp/2027',
      'tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,,https://jra.jp/2027',
    ].join('\n') + '\n',
  );
  writeFixtureFile(
    root,
    'race-series.csv',
    [
      SERIES_HEADER,
      'tokyo-yushun,1,,,https://jra.jp/derby',
    ].join('\n') + '\n',
  );
}

async function applyAdminEdits(): Promise<void> {
  const createdHorse = await createAdminHorse(db, admin, {
    slug: 'admin-horse', name: 'Admin Horse', name_ja: '管理馬', country: 'JP',
    foaled_year: '2022', sex: 'horse', starts: '4', wins: '3', record_as_of: '2026-12-10',
    active: 'true', legend: 'false', silk_pattern: 'diamond', silk_color_a: '#0055aa',
    silk_color_b: '#ffffff', source_url: 'https://jra.jp/admin-horse',
  });
  expect(createdHorse.ok).toBe(true);
  const [tokyo] = await db.select().from(venues).where(eq(venues.slug, 'tokyo'));
  expect((await updateAdminVenue(db, admin, {
    id: tokyo!.id, expectedVersion: tokyo!.version,
    input: {
      slug: 'tokyo', name_en: 'Tokyo Admin Edit', name_ja: '東京競馬場', country: 'JP',
      region: 'Tokyo-Admin', timezone: 'Asia/Tokyo', lat: '35.6625', lng: '139.485',
      surface: 'dirt;turf', direction: 'left', discipline: 'gallop', organiser: 'JRA',
      status: 'active', circumference_m: '2083', source_url: 'https://japanracing.jp/tokyo',
    },
  })).ok).toBe(true);
  const [alpha] = await db.select().from(horses).where(eq(horses.slug, 'alpha-horse'));
  expect((await updateAdminHorse(db, admin, {
    id: alpha!.id, expectedVersion: alpha!.version,
    input: {
      slug: 'alpha-horse', name: 'Alpha Admin', name_ja: 'アルファホース', country: 'JP',
      foaled_year: '2020', sex: 'horse', starts: '10', wins: '8', record_as_of: '2026-12-01',
      active: 'true', legend: 'true', silk_pattern: 'chevron', silk_color_a: '#112233',
      silk_color_b: '#ffffff', source_url: 'https://jra.jp/h1',
    },
  })).ok).toBe(true);
  const [jockey] = await db.select().from(jockeys).where(eq(jockeys.slug, 'yutaka-take'));
  expect((await updateAdminJockey(db, admin, {
    id: jockey!.id, expectedVersion: jockey!.version,
    input: {
      slug: 'yutaka-take', name: 'Yutaka Take Admin', name_ja: '武豊', country: 'JP',
      note_en: 'Admin note', note_ja: 'ベテラン騎手', note_vi: 'Kỵ sĩ kỳ cựu',
      source_url: 'https://jra.jp/j1',
    },
  })).ok).toBe(true);
  expect((await createAdminVenueEvent(db, admin, {
    venueSlug: 'tokyo',
    input: {
      year: '1981', on_date: '1981-11-29', kind: 'victory',
      title_en: 'Admin Event', title_ja: '管理イベント', title_vi: 'Sự kiện admin',
      summary_en: 'Added by admin', summary_ja: '管理者追加', summary_vi: 'Admin thêm',
      body_en: 'Body en', body_ja: '本文', body_vi: 'Nội dung',
      featured: 'false', horse_slugs: 'admin-horse', source_url: 'https://jra.jp/admin-ev',
    },
  })).ok).toBe(true);
}

beforeEach(async () => {
  db = await createTestDb();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-keep-existing-'));
  admin = await seedAdmin(db);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

async function assertKeptEntitiesInDb(): Promise<void> {
  const [tokyo] = await db.select().from(venues).where(eq(venues.slug, 'tokyo'));
  const [nakayama] = await db.select().from(venues).where(eq(venues.slug, 'nakayama'));
  const [adminHorse] = await db.select().from(horses).where(eq(horses.slug, 'admin-horse'));
  const [alphaHorse] = await db.select().from(horses).where(eq(horses.slug, 'alpha-horse'));
  const [betaHorse] = await db.select().from(horses).where(eq(horses.slug, 'beta-horse'));
  const [jockey] = await db.select().from(jockeys).where(eq(jockeys.slug, 'yutaka-take'));
  const events = await db.select().from(venueEvents);

  expect(tokyo?.nameEn).toBe('Tokyo Admin Edit');
  expect(tokyo?.editedByAdminAt).not.toBeNull();
  expect(nakayama?.region).toBe('Chiba-Updated');
  expect(adminHorse?.name).toBe('Admin Horse');
  expect(adminHorse?.editedByAdminAt).not.toBeNull();
  expect(alphaHorse?.name).toBe('Alpha Admin');
  expect(alphaHorse?.editedByAdminAt).not.toBeNull();
  expect(betaHorse?.wins).toBe(7);
  expect(jockey?.name).toBe('Yutaka Take Admin');
  expect(jockey?.editedByAdminAt).not.toBeNull();
  expect(events.some((e) => e.titleEn === 'Admin Event')).toBe(true);
}

describe('importer --keep-existing preservation', () => {
  it('keeps default behavior strict and preserves admin edits while updating other CSV rows', async () => {
    seedBaseCsvs(dir);
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);
    await applyAdminEdits();

    const defaultRun = await importAll(db, dir, { write: true });
    expect(defaultRun.ok).toBe(false);
    expect(defaultRun.adminConflicts?.length).toBeGreaterThanOrEqual(3);

    seedBaseCsvs(dir, { horseTwoWins: 7, nakayamaRegion: 'Chiba-Updated' });
    const keptRun = await importAll(db, dir, { write: true, keepExisting: true });
    expect(keptRun.ok).toBe(true);
    expect(keptRun.keptExisting).toBe(true);
    expect(keptRun.keptAdminEdits?.some((c) => c.table === 'venues' && c.key === 'tokyo')).toBe(true);
    expect(keptRun.keptAdminEdits?.some((c) => c.table === 'horses' && c.key === 'alpha-horse')).toBe(true);
    expect(keptRun.keptAdminEdits?.some((c) => c.table === 'jockeys' && c.key === 'yutaka-take')).toBe(true);
    expect(keptRun.files.find((f) => f.file === 'horses.csv')?.missing).toContain('admin-horse');
    expect(keptRun.files.find((f) => f.file === 'venue-events.csv')?.missing).toContain('tokyo|1981|Admin Event');

    await assertKeptEntitiesInDb();

    const thirdRun = await importAll(db, dir, { write: true, keepExisting: true });
    expect(thirdRun.ok).toBe(true);
    expect(thirdRun.keptExisting).toBe(true);
    expect(thirdRun.files.every((f) => f.added === 0 && f.changed === 0)).toBe(true);

    const formatted = formatReport(thirdRun);
    expect(formatted).toContain('kept admin edits:');
    expect(formatted).toContain('kept existing rows not in CSV:');
    expect(formatted).toContain('status: OK');
  });
});

describe('importer --keep-existing venue authority and flags', () => {
  it('treats admin-edited venue timezone and status as authoritative under keepExisting', async () => {
    seedBaseCsvs(dir);
    writeFixtureFile(
      dir,
      'venues.csv',
      [
        VENUES_HEADER,
        'tokyo,Tokyo Racecourse,東京競馬場,JP,Tokyo,Asia/Tokyo,35.6625,139.485,dirt;turf,left,gallop,JRA,active,2083,https://japanracing.jp/tokyo',
        'nakayama,Nakayama Racecourse,中山競馬場,JP,Chiba,Asia/Tokyo,35.72556,139.9625,dirt;turf,right,gallop,JRA,active,1840,https://japanracing.jp/nakayama',
        'kyoto,Kyoto Racecourse,京都競馬場,JP,Kyoto,Asia/Tokyo,34.907,135.726,dirt;turf,right,gallop,JRA,active,1894,https://japanracing.jp/kyoto',
      ].join('\n') + '\n',
    );
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);

    const [kyoto] = await db.select().from(venues).where(eq(venues.slug, 'kyoto'));
    const updated = await updateAdminVenue(db, admin, {
      id: kyoto!.id,
      expectedVersion: kyoto!.version,
      input: {
        slug: 'kyoto', name_en: 'Kyoto Racecourse', name_ja: '京都競馬場', country: 'JP',
        region: 'Kyoto', timezone: 'UTC', lat: '34.907', lng: '135.726',
        surface: 'dirt;turf', direction: 'right', discipline: 'gallop', organiser: 'JRA',
        status: 'closed', circumference_m: '1894', source_url: 'https://japanracing.jp/kyoto',
      },
    });
    expect(updated.ok).toBe(true);

    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'fairy-stakes,Fairy Stakes,フェアリーS,nakayama,2027-01-10,confirmed,G3,,turf,1600,false,,https://jra.jp/2027',
        'tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,,https://jra.jp/2027',
        'kyoto-test,Kyoto Test,京都テスト,kyoto,2027-06-06,confirmed,G3,,turf,1800,false,,https://jra.jp/2027',
      ].join('\n') + '\n',
    );
    await expect(importAll(db, dir, { write: true, keepExisting: true })).rejects.toThrow(/kyoto/i);
  });
});

describe('importer --keep-existing historical race and dateStatus guards', () => {
  it('allows unchanged historical races at an admin-closed venue and preserves admin dateStatus', async () => {
    seedBaseCsvs(dir);
    expect((await importAll(db, dir, { write: true })).ok).toBe(true);

    await db.update(raceDays).set({ status: 'finished', timeEstimated: false, dateStatus: 'tentative', editedByAdminAt: new Date() }).where(eq(raceDays.slug, 'nakayama-2027-01-10'));
    const [nakayama] = await db.select().from(venues).where(eq(venues.slug, 'nakayama'));
    expect((await updateAdminVenue(db, admin, {
      id: nakayama!.id,
      expectedVersion: nakayama!.version,
      input: {
        slug: 'nakayama', name_en: 'Nakayama Racecourse', name_ja: '中山競馬場', country: 'JP',
        region: 'Chiba', timezone: 'Asia/Tokyo', lat: '35.72556', lng: '139.9625',
        surface: 'dirt;turf', direction: 'right', discipline: 'gallop', organiser: 'JRA',
        status: 'closed', circumference_m: '1840', source_url: 'https://japanracing.jp/nakayama',
      },
    })).ok).toBe(true);

    const res = await importAll(db, dir, { write: true, keepExisting: true });
    expect(res.ok).toBe(true);
    const [day] = await db.select().from(raceDays).where(eq(raceDays.slug, 'nakayama-2027-01-10'));
    expect(day?.dateStatus).toBe('tentative');

    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'fairy-stakes,Fairy Stakes,フェアリーS,nakayama,2027-01-17,confirmed,G3,,turf,1600,false,,https://jra.jp/2027',
        'tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,,https://jra.jp/2027',
      ].join('\n') + '\n',
    );
    await expect(importAll(db, dir, { write: true, keepExisting: true })).rejects.toThrow(/nakayama/i);
  });
});

describe('importer --keep-existing flags and package script', () => {
  it('rejects incompatible flag combinations across importAll, dry-run tx, and CLI parser', async () => {
    seedBaseCsvs(dir);
    const data = loadImportDir(dir);

    for (const bad of [
      { allowMissing: true, keepExisting: true },
      { retireMissing: true, keepExisting: true },
      { overwriteAdminEdits: true, keepExisting: true },
    ]) {
      await expect(importAll(db, dir, { write: false, ...bad })).rejects.toThrow(/keep/i);
      await expect(
        db.transaction((tx) => runImportDryRunInTx(tx as unknown as Db, data, { allowMissing: false, ...bad })),
      ).rejects.toThrow(/keep/i);
    }

    expect(() => parseImportCliFlags(['--keep-existing', '--allow-missing'])).toThrow(/keep-existing/i);
    expect(() => parseImportCliFlags(['--keep-existing', '--retire-missing'])).toThrow(/keep-existing/i);
    expect(() => parseImportCliFlags(['--keep-existing', '--overwrite-admin-edits'])).toThrow(/keep-existing/i);
    expect(parseImportCliFlags(['--keep-existing']).keepExisting).toBe(true);
  });

  it('configures package.json db:setup to use --keep-existing', () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts['db:setup']).toContain('data:import -- --keep-existing');
  });
});
