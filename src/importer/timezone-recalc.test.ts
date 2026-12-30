import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays, raceSeries, races, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { loadImportDir } from './load';
import { importAll } from './plan';
import { RACES_HEADER, VENUES_HEADER, writeFixtureFile } from './test-fixtures';
import { assertNoFutureOpenDays, planVenues, readVenues } from './venues';

const MIDNIGHT_NOW = new Date('2027-05-01T02:00:00Z');

let db: Db;
let dir: string;

beforeEach(async () => {
  db = await createTestDb();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-tz-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function writeVenue(
  targetDir: string,
  slug: string,
  tz: string,
  country: 'US' | 'JP' = tz === 'Asia/Tokyo' ? 'JP' : 'US',
): void {
  const organiser = country === 'JP' ? 'JRA' : 'US';
  writeFixtureFile(
    targetDir,
    'venues.csv',
    [
      VENUES_HEADER,
      `${slug},${slug},,${country},Region,${tz},35.662,139.485,dirt;turf,left,gallop,${organiser},active,2000,https://example.com/${slug}`,
    ].join('\n') + '\n',
  );
}

const TOKYO_SEASON = 'seasons/2027/jra-graded.csv';

function writeTokyoRace(onDate: string): void {
  const race = `apr-race,Apr Race,,tokyo,${onDate},confirmed,G1,,turf,2000,false,15:00,https://example.com/a`;
  writeFixtureFile(dir, TOKYO_SEASON, `${RACES_HEADER}\n${race}\n`);
}

describe('C2 / IMP-1: correcting a timezone across UTC midnight', () => {
  it('Tokyo->NY keeps a day that is past in both zones, now and on the next import', async () => {
    writeVenue(dir, 'tokyo', 'Asia/Tokyo', 'JP');
    writeTokyoRace('2027-04-29');
    await importAll(db, dir, { write: true, now: MIDNIGHT_NOW });
    const [raceBefore] = await db
      .select({ startsAt: races.startsAt })
      .from(races)
      .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
      .where(and(eq(raceSeries.slug, 'apr-race'), eq(races.season, 2027)));
    const [dayBefore] = await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2027-04-29'));

    writeVenue(dir, 'tokyo', 'America/New_York', 'JP');
    expect((await importAll(db, dir, { write: true, now: MIDNIGHT_NOW })).ok).toBe(true);
    const again = await importAll(db, dir, { write: true, now: MIDNIGHT_NOW });
    expect(again.files.every((f) => f.changed === 0 && f.added === 0)).toBe(true);
    const [raceAfter] = await db
      .select({ startsAt: races.startsAt })
      .from(races)
      .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
      .where(and(eq(raceSeries.slug, 'apr-race'), eq(races.season, 2027)));
    const [dayAfter] = await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2027-04-29'));
    expect(raceAfter?.startsAt?.toISOString()).toBe(raceBefore?.startsAt?.toISOString());
    expect(dayAfter?.firstRaceAt.toISOString()).toBe(dayBefore?.firstRaceAt.toISOString());
  });
});

describe('IMP-1: a day still under way in the corrected timezone', () => {
  it('Tokyo->NY moves the day under way in New York once, and importing again changes nothing', async () => {
    writeVenue(dir, 'tokyo', 'Asia/Tokyo', 'JP');
    writeTokyoRace('2027-04-30');
    await importAll(db, dir, { write: true, now: MIDNIGHT_NOW });
    const readTimes = async () => {
      const [race] = await db.select({ startsAt: races.startsAt }).from(races);
      const [day] = await db.select().from(raceDays);
      return { startsAt: race?.startsAt?.toISOString(), firstRaceAt: day?.firstRaceAt.toISOString(), status: day?.status };
    };

    writeVenue(dir, 'tokyo', 'America/New_York', 'JP');
    expect((await importAll(db, dir, { write: true, now: MIDNIGHT_NOW })).ok).toBe(true);
    const corrected = await readTimes();
    // 15:00 in New York (UTC-4); the day opens at 10:00
    expect(corrected).toEqual({
      startsAt: '2027-04-30T19:00:00.000Z',
      firstRaceAt: '2027-04-30T14:00:00.000Z',
      status: 'on_sale',
    });

    const again = await importAll(db, dir, { write: true, now: MIDNIGHT_NOW });
    expect(again.files.every((f) => f.changed === 0 && f.added === 0)).toBe(true);
    expect(await readTimes()).toEqual(corrected);
  });

  it('NY->Tokyo at 2027-05-01T02:00:00Z shifts 2027-04-30 race once and is idempotent', async () => {
    writeVenue(dir, 'ny', 'America/New_York', 'US');
    writeFixtureFile(
      dir,
      'seasons/2027/us-graded.csv',
      [RACES_HEADER, 'apr-us,Apr US,,ny,2027-04-30,confirmed,G1,,dirt,2000,false,15:00,https://example.com/u'].join('\n') + '\n',
    );
    await importAll(db, dir, { write: true, now: MIDNIGHT_NOW });

    writeVenue(dir, 'ny', 'Asia/Tokyo', 'US');
    const shiftRes = await importAll(db, dir, { write: true, now: MIDNIGHT_NOW });
    expect(shiftRes.ok).toBe(true);

    const [raceShifted] = await db
      .select({ startsAt: races.startsAt })
      .from(races)
      .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
      .where(and(eq(raceSeries.slug, 'apr-us'), eq(races.season, 2027)));
    // 2027-04-30 15:00 Asia/Tokyo (+09:00) = 2027-04-30T06:00:00.000Z
    expect(raceShifted?.startsAt?.toISOString()).toBe('2027-04-30T06:00:00.000Z');

    const reimportRes = await importAll(db, dir, { write: true, now: MIDNIGHT_NOW });
    expect(reimportRes.ok).toBe(true);
    expect(reimportRes.files.every((f) => f.changed === 0 && f.added === 0)).toBe(true);
  });
});

describe('IMP-1: correcting the timezone without a season file', () => {
  it('Tokyo->NY moves that day too when only venues.csv is imported', async () => {
    writeVenue(dir, 'tokyo', 'Asia/Tokyo', 'JP');
    writeTokyoRace('2027-04-30');
    await importAll(db, dir, { write: true, now: MIDNIGHT_NOW });

    fs.rmSync(path.join(dir, TOKYO_SEASON));
    writeVenue(dir, 'tokyo', 'America/New_York', 'JP');
    expect((await importAll(db, dir, { write: true, now: MIDNIGHT_NOW })).ok).toBe(true);
    const [race] = await db.select({ startsAt: races.startsAt }).from(races);
    const [day] = await db.select().from(raceDays);
    expect(race?.startsAt?.toISOString()).toBe('2027-04-30T19:00:00.000Z');
    expect(day?.firstRaceAt.toISOString()).toBe('2027-04-30T14:00:00.000Z');
  });

  it('keeps the confirmed local time of a day whose sales have closed', async () => {
    writeVenue(dir, 'tokyo', 'Asia/Tokyo', 'JP');
    writeTokyoRace('2027-06-20');
    await importAll(db, dir, { write: true, now: MIDNIGHT_NOW });
    await db.update(raceDays).set({ status: 'closed', timeEstimated: false, firstRaceAt: new Date('2027-06-20T00:30:00Z') });

    fs.rmSync(path.join(dir, TOKYO_SEASON));
    writeVenue(dir, 'tokyo', 'America/New_York', 'JP');
    expect((await importAll(db, dir, { write: true, now: MIDNIGHT_NOW })).ok).toBe(true);
    const [day] = await db.select().from(raceDays);
    expect(day?.firstRaceAt.toISOString()).toBe('2027-06-20T13:30:00.000Z');
  });

  it('refuses to close the venue in the import that corrects its timezone while that day is on sale', async () => {
    writeVenue(dir, 'tokyo', 'Asia/Tokyo', 'JP');
    writeTokyoRace('2027-04-30');
    await importAll(db, dir, { write: true, now: MIDNIGHT_NOW });

    fs.rmSync(path.join(dir, TOKYO_SEASON));
    writeVenue(dir, 'tokyo', 'America/New_York', 'JP');
    const file = path.join(dir, 'venues.csv');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(',active,', ',closed,'));
    const attempt = importAll(db, dir, { write: true, now: MIDNIGHT_NOW });
    await expect(attempt).rejects.toThrow(/1 ngày đua on_sale/);
    expect((await db.select().from(venues))[0]?.status).toBe('active');
  });

  it('refuses a venue change at the end of the write when a race day opened after it was planned', async () => {
    writeVenue(dir, 'tokyo', 'Asia/Tokyo', 'JP');
    writeTokyoRace('2027-06-20');
    await importAll(db, dir, { write: true, now: MIDNIGHT_NOW });
    await db.update(raceDays).set({ status: 'finished' });
    const existing = await readVenues(db);
    const file = path.join(dir, 'venues.csv');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(',active,', ',closed,'));
    const plan = planVenues(existing, loadImportDir(dir).venues!);

    const nowIso = MIDNIGHT_NOW.toISOString();
    await expect(assertNoFutureOpenDays(db, plan, existing, nowIso)).resolves.toBeUndefined();
    await db.update(raceDays).set({ status: 'closed' });
    await expect(assertNoFutureOpenDays(db, plan, existing, nowIso)).rejects.toThrow(/1 ngày đua on_sale/);
  });
});

describe('F14: cancelled race days during timezone correction', () => {
  it('skips cancelled race days and their races when a venue timezone changes', async () => {
    writeVenue(dir, 'tokyo', 'Asia/Tokyo', 'JP');
    writeTokyoRace('2027-06-20');
    await importAll(db, dir, { write: true, now: MIDNIGHT_NOW });
    await db.update(raceDays).set({ status: 'cancelled' }).where(eq(raceDays.slug, 'tokyo-2027-06-20'));
    const [dayBefore] = await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2027-06-20'));
    const [raceBefore] = await db.select().from(races);

    fs.rmSync(path.join(dir, TOKYO_SEASON));
    writeVenue(dir, 'tokyo', 'America/New_York', 'JP');
    expect((await importAll(db, dir, { write: true, now: MIDNIGHT_NOW })).ok).toBe(true);
    const [dayAfter] = await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2027-06-20'));
    const [raceAfter] = await db.select().from(races);
    expect(dayAfter?.firstRaceAt.toISOString()).toBe(dayBefore?.firstRaceAt.toISOString());
    expect(raceAfter?.startsAt?.toISOString()).toBe(raceBefore?.startsAt?.toISOString());
  });
});
