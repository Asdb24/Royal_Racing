import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { outbox, raceDays, races, users, venueEvents, venues } from '@/db/schema';
import { createTestDb, createTestDbWithClient } from '@/db/testing';
import { updateRaceDaySchedule } from '@/modules/admin';
import type { Viewer } from '@/modules/identity';
import { formatReport } from './cli';
import { loadImportDir } from './load';
import { runImportDryRunInTx } from './orchestrate';
import { importAll } from './plan';
import { EVENTS_HEADER, RACES_HEADER, VENUES_HEADER, writeFixtureFile } from './test-fixtures';

let db: Db;
let dir: string;
let admin: Viewer;

beforeEach(async () => {
  db = await createTestDb();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-keep-keep-'));
  await db.insert(users).values({
    id: 'adm-keep', name: 'Admin Keep', email: 'adm-keep@example.com', emailVerified: true, role: 'admin', locale: 'en',
  });
  admin = { id: 'adm-keep', name: 'Admin Keep', email: 'adm-keep@example.com', emailVerified: true, role: 'admin', locale: 'en' };
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function writeVenues(root: string, tokyoDiscipline = 'gallop'): void {
  writeFixtureFile(
    root,
    'venues.csv',
    [
      VENUES_HEADER,
      `tokyo,Tokyo,東京競馬場,JP,Tokyo,Asia/Tokyo,35.6625,139.485,dirt;turf,left,${tokyoDiscipline},JRA,active,2083,https://japanracing.jp/tokyo`,
      'nakayama,Nakayama,中山競馬場,JP,Chiba,Asia/Tokyo,35.72556,139.9625,dirt;turf,right,gallop,JRA,active,1840,https://japanracing.jp/nakayama',
    ].join('\n') + '\n',
  );
}

function writeSeason(root: string, lines: readonly string[]): void {
  writeFixtureFile(root, 'seasons/2027/jra-graded.csv', [RACES_HEADER, ...lines].join('\n') + '\n');
}

function traceQueries(pglite: PGlite) {
  const queries: string[] = [];
  const origQuery = pglite.query.bind(pglite);
  const origExec = pglite.exec.bind(pglite);
  const origTx = pglite.transaction.bind(pglite);
  pglite.query = (async (...args: Parameters<PGlite['query']>) => {
    queries.push(String(args[0]));
    return origQuery(...args);
  }) as PGlite['query'];
  pglite.exec = (async (...args: Parameters<PGlite['exec']>) => {
    queries.push(String(args[0]));
    return origExec(...args);
  }) as PGlite['exec'];
  pglite.transaction = (async (cb: Parameters<PGlite['transaction']>[0]) =>
    origTx((tx) => {
      const tq = tx.query.bind(tx);
      const te = tx.exec.bind(tx);
      tx.query = ((...a: Parameters<typeof tq>) => { queries.push(String(a[0])); return tq(...a); }) as typeof tq;
      tx.exec = ((...a: Parameters<typeof te>) => { queries.push(String(a[0])); return te(...a); }) as typeof te;
      return cb(tx);
    })) as PGlite['transaction'];
  return { queries, restore: () => { pglite.query = origQuery; pglite.exec = origExec; pglite.transaction = origTx; } };
}

async function testPreservesAdminScheduleUnderKeepExisting() {
  writeVenues(dir);
  writeSeason(dir, [
    'fairy-stakes,Fairy Stakes,フェアリーS,nakayama,2027-01-10,confirmed,G3,,turf,1600,false,15:30,https://jra.jp/2027',
    'tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/2027',
  ]);
  await importAll(db, dir, { write: true });

  const [before] = await db.select().from(raceDays).where(eq(raceDays.slug, 'nakayama-2027-01-10'));
  const customTime = new Date('2027-01-10T02:15:00.000Z');
  const saved = await updateRaceDaySchedule(db, admin, {
    raceDayId: before!.id, expectedVersion: before!.version,
    firstRaceAt: customTime, timeEstimated: true, dateStatus: 'tentative',
    note: 'Holding tentative date while waiting on JRA confirmation',
  });
  expect(saved.ok).toBe(true);
  const [afterAdmin] = await db.select().from(raceDays).where(eq(raceDays.slug, 'nakayama-2027-01-10'));
  expect(afterAdmin?.editedByAdminAt).toBeInstanceOf(Date);

  // dry-run with keepExisting returns keptExisting report and lists kept admin race day edits.
  const dryRep = await db.transaction((tx) =>
    runImportDryRunInTx(tx as unknown as Db, loadImportDir(dir), { allowMissing: false, keepExisting: true }),
  );
  expect(dryRep.ok).toBe(true);
  expect(dryRep.keptExisting).toBe(true);
  expect(dryRep.keptAdminEdits?.some((c) => c.table === 'race_days' && c.key === 'nakayama-2027-01-10')).toBe(true);

  // change a race on that day so upsertRaceDays runs on non-empty dayAgg, plus syncRaceDayDateStatuses.
  writeSeason(dir, [
    'fairy-stakes,Fairy Stakes,フェアリーS,nakayama,2027-01-10,confirmed,G3,,turf,1600,false,14:00,https://jra.jp/2027-v2',
    'tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/2027',
  ]);
  const writeRep = await importAll(db, dir, { write: true, keepExisting: true });
  expect(writeRep.ok).toBe(true);
  expect(writeRep.keptAdminEdits?.some((c) => c.table === 'race_days' && c.key === 'nakayama-2027-01-10')).toBe(true);
  expect(formatReport(writeRep)).toContain('kept admin edits:');
  expect(formatReport(writeRep)).toContain('nakayama-2027-01-10');

  const [afterImport] = await db.select().from(raceDays).where(eq(raceDays.slug, 'nakayama-2027-01-10'));
  expect(afterImport?.dateStatus).toBe('tentative');
  expect(afterImport?.firstRaceAt.toISOString()).toBe(customTime.toISOString());
  const alertJobs = (await db.select().from(outbox)).filter(
    (o) => o.kind === 'dispatch_race_alerts' && (o.payload as { event?: string }).event === 'date_confirmed',
  );
  expect(alertJobs).toHaveLength(0);
}

async function testDepartedRaceKeepsAdminDateStatus() {
  writeVenues(dir);
  writeSeason(dir, [
    'race-a,Race A,レースA,nakayama,2027-01-10,tentative,G3,,turf,2000,false,15:00,https://jra.jp/a',
    'race-b,Race B,レースB,nakayama,2027-01-10,confirmed,G3,,turf,1600,false,12:00,https://jra.jp/b',
  ]);
  await importAll(db, dir, { write: true });
  const [day] = await db.select().from(raceDays).where(eq(raceDays.slug, 'nakayama-2027-01-10'));
  await db.update(raceDays).set({ editedByAdminAt: new Date(), dateStatus: 'confirmed', timeEstimated: true }).where(eq(raceDays.id, day!.id));
  writeSeason(dir, [
    'race-a,Race A,レースA,nakayama,2027-01-10,tentative,G3,,turf,2000,false,15:00,https://jra.jp/a',
    'race-b,Race B,レースB,nakayama,2027-01-11,confirmed,G3,,turf,1600,false,12:00,https://jra.jp/b',
  ]);
  await importAll(db, dir, { write: true, keepExisting: true });
  const [after] = await db.select().from(raceDays).where(eq(raceDays.slug, 'nakayama-2027-01-10'));
  expect(after?.dateStatus).toBe('confirmed');
}

async function testCancelledRaceDayLocked() {
  writeVenues(dir);
  writeSeason(dir, ['tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-05-30,tentative,G1,,turf,2400,false,15:40,https://jra.jp/2027']);
  await importAll(db, dir, { write: true });
  const cancelledAt = new Date('2027-05-30T03:00:00.000Z');
  await db.update(raceDays).set({ status: 'cancelled', dateStatus: 'tentative', firstRaceAt: cancelledAt }).where(eq(raceDays.slug, 'tokyo-2027-05-30'));
  writeSeason(dir, ['tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,14:00,https://jra.jp/2027-v2']);
  await importAll(db, dir, { write: true, keepExisting: true });
  const [afterSameDay] = await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2027-05-30'));
  expect(afterSameDay?.status).toBe('cancelled');
  expect(afterSameDay?.dateStatus).toBe('tentative');
  expect(afterSameDay?.firstRaceAt.toISOString()).toBe(cancelledAt.toISOString());

  writeSeason(dir, ['tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-06-06,confirmed,G1,,turf,2400,false,15:40,https://jra.jp/2027-v3']);
  await importAll(db, dir, { write: true, keepExisting: true });
  const [afterMove] = await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2027-05-30'));
  expect(afterMove).toEqual(afterSameDay);
  const [moved] = await db.select().from(races).innerJoin(raceDays, eq(races.raceDayId, raceDays.id));
  expect(moved?.race_days.slug).toBe('tokyo-2027-06-06');
}

async function testUneditedVenueDisciplineRejected() {
  writeVenues(dir, 'gallop');
  writeSeason(dir, ['tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,,https://jra.jp/2027']);
  await importAll(db, dir, { write: true });
  writeVenues(dir, 'harness');
  writeSeason(dir, ['tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-06-06,confirmed,G1,,turf,2400,false,,https://jra.jp/2027']);
  await expect(importAll(db, dir, { write: true, keepExisting: true })).rejects.toThrow(/harness/);
}

async function testAdminVenueDisciplineExemption() {
  writeVenues(dir, 'gallop');
  writeSeason(dir, ['tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,,https://jra.jp/2027']);
  await importAll(db, dir, { write: true });
  await db.update(venues).set({ disciplines: ['harness'], editedByAdminAt: new Date() }).where(eq(venues.slug, 'tokyo'));
  expect((await importAll(db, dir, { write: true, keepExisting: true })).ok).toBe(true);
  writeSeason(dir, ['tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-06-06,confirmed,G1,,turf,2400,false,,https://jra.jp/2027']);
  await expect(importAll(db, dir, { write: true, keepExisting: true })).rejects.toThrow(/harness/);
}

async function testEventRenameAllowedUnderKeepExisting() {
  writeVenues(dir);
  writeFixtureFile(dir, 'venue-events.csv', [
    EVENTS_HEADER,
    'tokyo,1933,1933-11-26,founding,Opening,開場,Khai trương,Opened,開場,Mở cửa,Body,本文,Nội dung,true,,https://jra.jp/e1',
  ].join('\n') + '\n');
  await importAll(db, dir, { write: true });
  writeFixtureFile(dir, 'venue-events.csv', [
    EVENTS_HEADER,
    'tokyo,1933,1933-11-26,founding,Opening day,開場,Khai trương,Opened,開場,Mở cửa,Body,本文,Nội dung,true,,https://jra.jp/e1',
  ].join('\n') + '\n');
  expect((await importAll(db, dir, { write: true, keepExisting: true })).ok).toBe(true);
  expect(await db.select().from(venueEvents)).toHaveLength(2);
}

async function testSingleReadSeasonsAndReadOnlyTx() {
  const { db: spyDb, client } = await createTestDbWithClient();
  writeVenues(dir);
  writeSeason(dir, ['tokyo-yushun,Tokyo Yushun,日本ダービー,tokyo,2027-05-30,confirmed,G1,,turf,2400,false,,https://jra.jp/2027']);
  await importAll(spyDb, dir, { write: true });
  const spy = traceQueries(client);
  const rep = await importAll(spyDb, dir, { write: false, keepExisting: true });
  spy.restore();
  expect(rep.ok).toBe(true);
  expect(rep.keptExisting).toBe(true);
  expect(spy.queries.some((q) => /REPEATABLE READ,\s*READ ONLY/i.test(q))).toBe(true);
  const readRacesCalls = spy.queries.filter((q) => /from\s+"races"\s+inner join\s+"race_series"/i.test(q));
  expect(readRacesCalls).toHaveLength(1);
}

describe('importer protections', () => {
  it('preserves admin schedule even when timeEstimated=true and CSV changes', testPreservesAdminScheduleUnderKeepExisting);
  it('keeps admin-edited day dateStatus when another race departs under keepExisting', testDepartedRaceKeepsAdminDateStatus);
  it('keeps a cancelled day as it was, and lets its race move to a new date', testCancelledRaceDayLocked);
  it('rejects discipline change for unedited venue and moved race under keepExisting', testUneditedVenueDisciplineRejected);
  it('allows unchanged race at admin-edited venue with new discipline, rejects when moved', testAdminVenueDisciplineExemption);
  it('allows adding a renamed venue event under keepExisting', testEventRenameAllowedUnderKeepExisting);
  it('dry-run keepExisting uses REPEATABLE READ READ ONLY and calls readSeasons once', testSingleReadSeasonsAndReadOnlyTx);
});
