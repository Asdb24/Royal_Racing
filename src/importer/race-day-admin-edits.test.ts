import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { outbox, raceDays, raceSeries, races } from '@/db/schema';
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

function writeRaces(...rows: Array<[slug: string, date: string, status: 'confirmed' | 'tentative', start: string]>): void {
  const lines = rows.map(([slug, date, status, start]) =>
    `${slug},Race ${slug},レース${slug},nakayama,${date},${status},G3,,turf,1600,false,${start},https://jra.jp/${slug}`);
  writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', [RACES_HEADER, ...lines].join('\n') + '\n');
}

async function editByAdmin(slug = EDITED): Promise<void> {
  await db.update(raceDays)
    .set({ dateStatus: 'tentative', firstRaceAt: ADMIN_TIME, timeEstimated: false, editedByAdminAt: new Date() })
    .where(eq(raceDays.slug, slug));
}

async function findDay(slug: string) {
  const [day] = await db.select().from(raceDays).where(eq(raceDays.slug, slug));
  return day;
}

async function dateConfirmedJobs() {
  const jobs = await db.select().from(outbox);
  return jobs.filter((job) => (job.payload as { event?: string }).event === 'date_confirmed');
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
    expect(await dateConfirmedJobs()).toHaveLength(0);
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
    expect(await dateConfirmedJobs()).toHaveLength(0);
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
    expect(report.keptAdminEdits).toBeUndefined();
  });

  it('hands back a day that a race left', async () => {
    writeRaces(['a', '2027-01-10', 'confirmed', '15:30'], ['b', '2027-01-10', 'confirmed', '12:00']);
    await importAll(db, dir, { write: true, ...EARLY });
    await editByAdmin();
    writeRaces(['a', '2027-01-10', 'confirmed', '15:30'], ['b', '2027-01-11', 'confirmed', '12:00']);
    await importAll(db, dir, { write: true, overwriteAdminEdits: true, ...EARLY });
    expect(await findDay(EDITED)).toMatchObject({ dateStatus: 'confirmed', timeEstimated: true, editedByAdminAt: null });
  });

  it('leaves a day that is over as it was', async () => {
    writeRaces(['a', '2027-01-10', 'confirmed', '15:30']);
    await importAll(db, dir, { write: true, ...EARLY });
    await editByAdmin();
    writeRaces(['a', '2027-01-10', 'confirmed', '10:00']);
    await importAll(db, dir, { write: true, overwriteAdminEdits: true, now: new Date('2027-02-01T00:00:00.000Z') });
    expect(await findDay(EDITED)).toMatchObject({ dateStatus: 'tentative', firstRaceAt: ADMIN_TIME, timeEstimated: false });
  });
});

describe('races that leave an edited or cancelled day', () => {
  it('reports the lost schedule, not a kept one, when the last race moves away', async () => {
    writeRaces(['a', '2027-01-10', 'confirmed', '15:30']);
    await importAll(db, dir, { write: true, ...EARLY });
    await editByAdmin();
    writeRaces(['a', '2027-01-17', 'confirmed', '15:30']);
    const report = await importAll(db, dir, { write: true, ...EARLY });
    expect(await findDay(EDITED)).toBeUndefined();
    expect(report.keptAdminEdits).toBeUndefined();
    expect(report.lostAdminEdits).toEqual([kept(EDITED)]);
    expect(formatReport(report)).toContain('admin edits lost');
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
