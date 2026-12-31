import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { outbox, raceAlerts, raceDays, raceSeries, races, users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { formatReport } from './cli';
import { importAll } from './plan';
import { RACES_HEADER, VENUES_HEADER, writeFixtureFile } from './test-fixtures';

const EDITED = 'nakayama-2027-01-10';
const ADMIN_TIME = new Date('2027-01-10T02:15:00.000Z');
const EARLY = { now: new Date('2026-12-01T00:00:00.000Z') };

let db: Db;
let dir: string;

beforeEach(async () => {
  db = await createTestDb();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-day-edits-'));
  writeFixtureFile(dir, 'venues.csv', [
    VENUES_HEADER,
    'nakayama,Nakayama,中山競馬場,JP,Chiba,Asia/Tokyo,35.72556,139.9625,dirt;turf,right,gallop,JRA,active,1840,https://japanracing.jp/nakayama',
  ].join('\n') + '\n');
});

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

type RaceLine = [slug: string, date: string, status: 'confirmed' | 'tentative', start: string];

function writeRaces(...rows: RaceLine[]): void {
  writeRaceFile('jra-graded', rows);
}

function writeRaceFile(group: 'jra-graded' | 'jra-listed', rows: readonly RaceLine[]): void {
  const lines = rows.map(([slug, date, status, start]) =>
    `${slug},Race ${slug},レース${slug},nakayama,${date},${status},G3,,turf,1600,false,${start},https://jra.jp/${slug}`);
  writeFixtureFile(dir, `seasons/2027/${group}.csv`, [RACES_HEADER, ...lines].join('\n') + '\n');
}

/** Alerts are only queued for days somebody follows, so a fan follows every edited day. */
async function editByAdmin(slug = EDITED): Promise<void> {
  await db.insert(users).values({ id: 'fan', name: 'Fan', email: 'fan@example.com', emailVerified: true, role: 'customer', locale: 'en' }).onConflictDoNothing();
  await db.insert(raceAlerts).values({ userId: 'fan', raceDayId: (await findDay(slug))!.id });
  await db.delete(outbox);
  await db.update(raceDays)
    .set({ dateStatus: 'tentative', firstRaceAt: ADMIN_TIME, timeEstimated: false, editedByAdminAt: new Date() })
    .where(eq(raceDays.slug, slug));
}

async function findDay(slug: string) {
  const [day] = await db.select().from(raceDays).where(eq(raceDays.slug, slug));
  return day;
}

async function raceIdOf(slug: string): Promise<number> {
  const [row] = await db.select({ id: races.id }).from(races)
    .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id)).where(eq(raceSeries.slug, slug));
  return row!.id;
}

async function alertJobs(): Promise<unknown[]> {
  const jobs = await db.select().from(outbox).where(eq(outbox.kind, 'dispatch_race_alerts'));
  return jobs.map((job) => (job.payload as { event?: string }).event);
}

const kept = (key: string) => expect.objectContaining({ table: 'race_days', key });

describe('an ordinary import keeps the schedule an admin set', () => {
  it('when nothing on the day changed', async () => {
    writeRaces(['a', '2027-01-10', 'confirmed', '15:30']);
    await importAll(db, dir, { write: true, ...EARLY });
    await editByAdmin();
    const report = await importAll(db, dir, { write: true, ...EARLY });
    expect(await findDay(EDITED)).toMatchObject({ dateStatus: 'tentative', firstRaceAt: ADMIN_TIME, timeEstimated: false });
    expect(report.keptAdminEdits).toEqual([kept(EDITED)]);
    expect(formatReport(report)).toContain('kept admin edits:');
    expect(await alertJobs()).toEqual([]);
  });

  it('when a race on the day changes and another one leaves it', async () => {
    writeRaces(['a', '2027-01-10', 'tentative', '15:30'], ['b', '2027-01-10', 'tentative', '12:00']);
    await importAll(db, dir, { write: true, ...EARLY });
    await editByAdmin();
    writeRaces(['a', '2027-01-10', 'confirmed', '14:00'], ['b', '2027-01-11', 'confirmed', '12:00']);
    await importAll(db, dir, { write: true, ...EARLY });
    const day = await findDay(EDITED);
    expect(day).toMatchObject({ dateStatus: 'tentative', firstRaceAt: ADMIN_TIME, timeEstimated: false });
    expect(day?.editedByAdminAt).toBeInstanceOf(Date);
    expect(await alertJobs()).toEqual([]);
  });
});

describe('an import that may overwrite admin edits', () => {
  it('hands the whole day back to the file, even when its row did not change', async () => {
    writeRaces(['a', '2027-01-10', 'confirmed', '09:00']);
    await importAll(db, dir, { write: true, ...EARLY });
    const fromFile = await findDay(EDITED);
    await editByAdmin();
    const report = await importAll(db, dir, { write: true, overwriteAdminEdits: true, ...EARLY });
    expect(await findDay(EDITED)).toMatchObject({
      dateStatus: 'confirmed', firstRaceAt: fromFile!.firstRaceAt, timeEstimated: true, editedByAdminAt: null,
    });
    expect(await alertJobs()).toEqual(['date_confirmed', 'time_changed']);
    expect(report.keptAdminEdits).toBeUndefined();
  });

  it('hands back a day that a race left', async () => {
    writeRaceFile('jra-listed', [['a', '2027-01-10', 'confirmed', '15:30']]);
    writeRaces(['b', '2027-01-10', 'confirmed', '12:00']);
    await importAll(db, dir, { write: true, ...EARLY });
    await editByAdmin();
    // Only the file of the race that moves is imported, so nothing else names the day it leaves.
    fs.rmSync(path.join(dir, 'seasons/2027/jra-listed.csv'));
    writeRaces(['b', '2027-01-11', 'confirmed', '12:00']);
    await importAll(db, dir, { write: true, overwriteAdminEdits: true, ...EARLY });
    expect(await findDay(EDITED)).toMatchObject({ dateStatus: 'confirmed', timeEstimated: true, editedByAdminAt: null });
  });

  it('leaves a day that is over as it was', async () => {
    writeRaces(['a', '2027-01-10', 'confirmed', '15:30']);
    await importAll(db, dir, { write: true, ...EARLY });
    await editByAdmin();
    // The race itself must change too, or the import has no reason to write the day at all.
    await db.update(races).set({ grade: 'G1' }).where(eq(races.id, (await raceIdOf('a'))));
    writeRaces(['a', '2027-01-10', 'confirmed', '10:00']);
    await importAll(db, dir, { write: true, overwriteAdminEdits: true, now: new Date('2027-02-01T00:00:00.000Z') });
    expect(await findDay(EDITED)).toMatchObject({ dateStatus: 'tentative', firstRaceAt: ADMIN_TIME, timeEstimated: false });
  });

  it('says that a day that is over stays, and does not offer overwriting for it', async () => {
    writeRaces(['a', '2027-01-10', 'confirmed', '15:30'], ['b', '2027-03-07', 'confirmed', '15:30']);
    await importAll(db, dir, { write: true, ...EARLY });
    await editByAdmin();
    await editByAdmin('nakayama-2027-03-07');
    const later = { write: false, now: new Date('2027-02-01T00:00:00.000Z') };
    expect((await importAll(db, dir, later)).keptAdminEdits).toEqual([kept('nakayama-2027-03-07')]);
    expect((await importAll(db, dir, { ...later, overwriteAdminEdits: true })).keptAdminEdits).toEqual([kept(EDITED)]);
  });
});

describe('an import that removes races and may overwrite admin edits', () => {
  it('works out the day once, without the race it removes', async () => {
    writeRaces(['a', '2027-01-10', 'tentative', '15:30'], ['b', '2027-01-10', 'confirmed', '09:00']);
    await importAll(db, dir, { write: true, ...EARLY });
    await db.update(races).set({ grade: 'G1' }).where(eq(races.id, (await raceIdOf('a'))));
    await editByAdmin();
    const before = await findDay(EDITED);
    writeRaces(['a', '2027-01-10', 'tentative', '15:30']);
    const report = await importAll(db, dir, { write: true, retireMissing: true, maxRetire: 5, overwriteAdminEdits: true, ...EARLY });
    expect(report.blocked).toBeUndefined();
    const day = await findDay(EDITED);
    expect(day).toMatchObject({ dateStatus: 'tentative', timeEstimated: true, editedByAdminAt: null, version: before!.version + 1 });
    expect(await alertJobs()).toEqual(['time_changed']);
  });

  it.each([
    ['an edited day', true, ['time_changed']],
    ['a day nobody edited', false, ['time_changed']],
  ])('tells the followers of %s once when one race moves away and another is removed', async (_name, edited, jobs) => {
    writeRaces(['a', '2027-01-10', 'tentative', '15:30'], ['b', '2027-01-10', 'confirmed', '09:00'], ['c', '2027-01-10', 'confirmed', '08:00']);
    await importAll(db, dir, { write: true, ...EARLY });
    await editByAdmin();
    if (!edited) await db.update(raceDays).set({ editedByAdminAt: null, timeEstimated: true, firstRaceAt: new Date('2027-01-09T23:00:00.000Z') });
    const before = await findDay(EDITED);
    writeRaces(['a', '2027-01-10', 'tentative', '15:30'], ['c', '2027-01-17', 'confirmed', '08:00']);
    await importAll(db, dir, { write: true, retireMissing: true, maxRetire: 5, overwriteAdminEdits: edited, ...EARLY });
    expect(await findDay(EDITED)).toMatchObject({
      dateStatus: 'tentative', firstRaceAt: new Date('2027-01-10T01:00:00.000Z'), version: before!.version + 1,
    });
    expect(await alertJobs()).toEqual(jobs);
  });

  it('does not report a lost schedule when removing the race is blocked', async () => {
    writeRaces(['a', '2027-01-10', 'confirmed', '15:30'], ['b', '2027-01-17', 'confirmed', '15:30']);
    await importAll(db, dir, { write: true, ...EARLY });
    await editByAdmin();
    writeRaces(['b', '2027-01-17', 'confirmed', '15:30']);
    for (const write of [false, true]) {
      const report = await importAll(db, dir, { write, retireMissing: true, maxRetire: 0, ...EARLY });
      expect(report.blocked?.length).toBeGreaterThan(0);
      expect(report.lostAdminEdits).toBeUndefined();
    }
    expect(await findDay(EDITED)).toMatchObject({ firstRaceAt: ADMIN_TIME });
  });
});

describe('races that leave an edited or cancelled day', () => {
  it('reports the lost schedule, not a kept one, when the last race moves away', async () => {
    writeRaces(['a', '2027-01-10', 'confirmed', '15:30']);
    await importAll(db, dir, { write: true, ...EARLY });
    await editByAdmin();
    writeRaces(['a', '2027-01-17', 'confirmed', '15:30']);
    const report = await importAll(db, dir, { write: true, ...EARLY });
    // Somebody follows the day, so it is cancelled instead of deleted.
    expect(await findDay(EDITED)).toMatchObject({ status: 'cancelled' });
    expect(report.keptAdminEdits).toBeUndefined();
    expect(report.lostAdminEdits).toEqual([kept(EDITED)]);
    expect(formatReport(report)).toContain('admin edits lost');
  });

  it('reports the lost schedule when admin edits may be overwritten too', async () => {
    writeRaces(['a', '2027-01-10', 'confirmed', '15:30']);
    await importAll(db, dir, { write: true, ...EARLY });
    await editByAdmin();
    writeRaces(['a', '2027-01-17', 'confirmed', '15:30']);
    for (const write of [false, true]) {
      const report = await importAll(db, dir, { write, overwriteAdminEdits: true, ...EARLY });
      expect(report.lostAdminEdits).toEqual([kept(EDITED)]);
      expect(report.keptAdminEdits).toBeUndefined();
    }
  });

  it('says nothing about schedules when missing rows stop the import', async () => {
    writeRaces(['a', '2027-01-10', 'confirmed', '15:30'], ['b', '2027-01-17', 'confirmed', '15:30']);
    await importAll(db, dir, { write: true, ...EARLY });
    await editByAdmin();
    writeRaces(['a', '2027-01-10', 'confirmed', '15:30']);
    for (const write of [false, true]) {
      const report = await importAll(db, dir, { write, ...EARLY });
      expect(report.ok).toBe(false);
      expect(report.keptAdminEdits).toBeUndefined();
    }
  });

  it('holds a race of a cancelled day again on a new date and leaves the cancelled day alone', async () => {
    writeRaces(['a', '2027-01-10', 'confirmed', '15:30']);
    await importAll(db, dir, { write: true, ...EARLY });
    await db.update(raceDays).set({ status: 'cancelled' }).where(eq(raceDays.slug, EDITED));
    const before = await findDay(EDITED);
    writeRaces(['a', '2027-01-17', 'confirmed', '15:30']);
    await importAll(db, dir, { write: true, ...EARLY });
    expect(await findDay(EDITED)).toEqual(before);
    const [race] = await db.select({ day: raceDays.slug }).from(races)
      .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
      .innerJoin(raceDays, eq(races.raceDayId, raceDays.id));
    expect(race?.day).toBe('nakayama-2027-01-17');
  });

  it('still refuses to move a race that was run', async () => {
    writeRaces(['a', '2027-01-10', 'confirmed', '15:30']);
    await importAll(db, dir, { write: true, ...EARLY });
    await db.update(raceDays).set({ status: 'finished' }).where(eq(raceDays.slug, EDITED));
    writeRaces(['a', '2027-01-17', 'confirmed', '15:30']);
    await expect(importAll(db, dir, { write: true, ...EARLY })).rejects.toThrow(/nakayama-2027-01-10/);
  });
});
