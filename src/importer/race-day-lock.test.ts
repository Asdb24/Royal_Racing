import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays, raceSeries, races, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { importAll } from './plan';
import {
  isRaceDayLocked,
  raceDayLockCutoffDate,
  todayInTz,
  type RaceDayStatus,
} from './race-day-lock';
import { RACES_HEADER, VENUES_HEADER, writeFixtureFile } from './test-fixtures';

const STATUSES: readonly RaceDayStatus[] = ['draft', 'on_sale', 'closed', 'finished', 'cancelled'];
const MIDNIGHT_NOW_ISO = '2027-05-01T02:00:00Z';
const MIDNIGHT_NOW = new Date(MIDNIGHT_NOW_ISO);

let db: Db;
let dir: string;

beforeEach(async () => {
  db = await createTestDb();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-daylock-'));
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

function writeTwoVenues(
  targetDir: string,
  tzA: string,
  tzB: string,
  cA: 'US' | 'JP' = tzA === 'Asia/Tokyo' ? 'JP' : 'US',
  cB: 'US' | 'JP' = tzB === 'Asia/Tokyo' ? 'JP' : 'US',
): void {
  writeFixtureFile(
    targetDir,
    'venues.csv',
    [
      VENUES_HEADER,
      `alpha,Alpha,,${cA},Region,${tzA},35.662,139.485,dirt;turf,left,gallop,${cA === 'JP' ? 'JRA' : 'US'},active,2000,https://example.com/alpha`,
      `beta,Beta,,${cB},Region,${tzB},38.203,-85.770,dirt;turf,left,gallop,${cB === 'JP' ? 'JRA' : 'US'},active,1609,https://example.com/beta`,
    ].join('\n') + '\n',
  );
}

function seasonFileFor(country: 'US' | 'JP'): string {
  return country === 'JP' ? 'seasons/2027/jra-graded.csv' : 'seasons/2027/us-graded.csv';
}

describe('isRaceDayLocked matrix', () => {
  it('computes todayInTz and cutoff across UTC midnight', () => {
    expect(todayInTz(MIDNIGHT_NOW_ISO, 'Asia/Tokyo')).toBe('2027-05-01');
    expect(todayInTz(MIDNIGHT_NOW_ISO, 'America/New_York')).toBe('2027-04-30');
    const cutoff = (oldTz: string, newTz: string) => raceDayLockCutoffDate(oldTz, newTz, MIDNIGHT_NOW_ISO);
    expect(cutoff('Asia/Tokyo', 'Asia/Tokyo')).toBe('2027-05-01');
    expect(cutoff('America/New_York', 'America/New_York')).toBe('2027-04-30');
    expect(cutoff('Asia/Tokyo', 'America/New_York')).toBe('2027-04-30');
    expect(cutoff('America/New_York', 'Asia/Tokyo')).toBe('2027-04-30');
  });

  const tzCases = [
    { label: 'none (Tokyo)', oldTz: 'Asia/Tokyo', newTz: 'Asia/Tokyo', cutoff: '2027-05-01' },
    { label: 'none (NY)', oldTz: 'America/New_York', newTz: 'America/New_York', cutoff: '2027-04-30' },
    { label: 'Tokyo->NY', oldTz: 'Asia/Tokyo', newTz: 'America/New_York', cutoff: '2027-04-30' },
    { label: 'NY->Tokyo', oldTz: 'America/New_York', newTz: 'Asia/Tokyo', cutoff: '2027-04-30' },
  ] as const;

  it('covers status × relative day × timezone change', () => {
    for (const status of STATUSES) {
      for (const tc of tzCases) {
        const dates = [
          { label: 'past', onDate: tc.cutoff === '2027-05-01' ? '2027-04-30' : '2027-04-29', expectedPast: true },
          { label: 'today', onDate: tc.cutoff, expectedPast: false },
          { label: 'future', onDate: '2027-05-02', expectedPast: false },
        ];
        for (const d of dates) {
          const locked = isRaceDayLocked({
            onDate: d.onDate,
            status,
            oldTimezone: tc.oldTz,
            newTimezone: tc.newTz,
            nowIso: MIDNIGHT_NOW_ISO,
          });
          expect(locked, `${status} / ${tc.label} / ${d.label}`).toBe(
            status === 'finished' || d.expectedPast,
          );
        }
      }
    }
  });
});

describe('C1: reconcileDepartedRaceDays protects locked finished and past days', () => {
  it('preserves first_race_at when moving a race off a finished occupied day (with tz change)', async () => {
    writeTwoVenues(dir, 'America/New_York', 'America/New_York');
    writeFixtureFile(
      dir,
      'seasons/2027/us-graded.csv',
      [
        RACES_HEADER,
        'early-race,Early Race,,alpha,2027-06-10,confirmed,G2,,dirt,1600,false,09:00,https://example.com/e',
        'late-race,Late Race,,alpha,2027-06-10,confirmed,G1,,dirt,2000,false,15:00,https://example.com/l',
      ].join('\n') + '\n',
    );
    await importAll(db, dir, { write: true, now: MIDNIGHT_NOW });

    await db.update(raceDays).set({ status: 'finished' }).where(eq(raceDays.slug, 'alpha-2027-06-10'));
    const [dayBefore] = await db.select().from(raceDays).where(eq(raceDays.slug, 'alpha-2027-06-10'));

    writeTwoVenues(dir, 'America/Chicago', 'America/New_York');
    writeFixtureFile(
      dir,
      'seasons/2027/us-graded.csv',
      [
        RACES_HEADER,
        'early-race,Early Race,,beta,2027-06-11,confirmed,G2,,dirt,1600,false,13:00,https://example.com/e',
        'late-race,Late Race,,alpha,2027-06-10,confirmed,G1,,dirt,2000,false,15:00,https://example.com/l',
      ].join('\n') + '\n',
    );
    const res = await importAll(db, dir, { write: true, now: MIDNIGHT_NOW });
    expect(res.ok).toBe(true);

    const [dayAfter] = await db.select().from(raceDays).where(eq(raceDays.slug, 'alpha-2027-06-10'));
    expect(dayAfter?.firstRaceAt.toISOString()).toBe(dayBefore?.firstRaceAt.toISOString());
    expect(dayAfter?.status).toBe('finished');
  });

  it('preserves first_race_at when moving a race off a past occupied day (with tz change)', async () => {
    writeTwoVenues(dir, 'Asia/Tokyo', 'America/New_York');
    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'early-race,Early Race,,alpha,2027-04-29,confirmed,G2,,turf,1600,false,07:00,https://example.com/e',
        'late-race,Late Race,,alpha,2027-04-29,confirmed,G1,,turf,2000,false,15:00,https://example.com/l',
      ].join('\n') + '\n',
    );
    await importAll(db, dir, { write: true, now: MIDNIGHT_NOW });
    const [dayBefore] = await db.select().from(raceDays).where(eq(raceDays.slug, 'alpha-2027-04-29'));

    // Tokyo -> NY across UTC midnight: 2027-04-29 is past in both zones
    writeTwoVenues(dir, 'America/New_York', 'America/New_York', 'JP', 'US');
    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        'early-race,Early Race,,beta,2027-06-11,confirmed,G2,,turf,1600,false,13:00,https://example.com/e',
        'late-race,Late Race,,alpha,2027-04-29,confirmed,G1,,turf,2000,false,15:00,https://example.com/l',
      ].join('\n') + '\n',
    );
    const res = await importAll(db, dir, { write: true, now: MIDNIGHT_NOW });
    expect(res.ok).toBe(true);

    const [dayAfter] = await db.select().from(raceDays).where(eq(raceDays.slug, 'alpha-2027-04-29'));
    expect(dayAfter?.firstRaceAt.toISOString()).toBe(dayBefore?.firstRaceAt.toISOString());
  });
});

describe('C1: reconcileDepartedRaceDays keeps emptied locked days', () => {
  it('does not delete or cancel a finished or past day when its sole race moves away', async () => {
    writeTwoVenues(dir, 'America/New_York', 'America/New_York');
    writeFixtureFile(
      dir,
      'seasons/2027/us-graded.csv',
      [
        RACES_HEADER,
        'fin-race,Fin Race,,alpha,2027-06-15,confirmed,G1,,dirt,2000,false,15:00,https://example.com/fin',
        'past-race,Past Race,,alpha,2027-04-20,confirmed,G2,,dirt,1600,false,15:00,https://example.com/past',
      ].join('\n') + '\n',
    );
    await importAll(db, dir, { write: true, now: MIDNIGHT_NOW });
    await db.update(raceDays).set({ status: 'finished' }).where(eq(raceDays.slug, 'alpha-2027-06-15'));

    writeFixtureFile(
      dir,
      'seasons/2027/us-graded.csv',
      [
        RACES_HEADER,
        'fin-race,Fin Race,,beta,2027-06-16,confirmed,G1,,dirt,2000,false,15:00,https://example.com/fin',
        'past-race,Past Race,,beta,2027-06-17,confirmed,G2,,dirt,1600,false,15:00,https://example.com/past',
      ].join('\n') + '\n',
    );
    const res = await importAll(db, dir, { write: true, now: MIDNIGHT_NOW });
    expect(res.ok).toBe(true);

    const [finDay] = await db.select().from(raceDays).where(eq(raceDays.slug, 'alpha-2027-06-15'));
    const [pastDay] = await db.select().from(raceDays).where(eq(raceDays.slug, 'alpha-2027-04-20'));
    expect(finDay?.status).toBe('finished');
    expect(pastDay?.status).toBe('on_sale');
  });
});

describe('C2 / IMP-1: correcting a timezone across UTC midnight', () => {
  it('Tokyo->NY keeps a day that is past in both zones, now and on the next import', async () => {
    writeVenue(dir, 'tokyo', 'Asia/Tokyo', 'JP');
    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [RACES_HEADER, 'apr-race,Apr Race,,tokyo,2027-04-29,confirmed,G1,,turf,2000,false,15:00,https://example.com/a'].join('\n') + '\n',
    );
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
    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [RACES_HEADER, 'apr-race,Apr Race,,tokyo,2027-04-30,confirmed,G1,,turf,2000,false,15:00,https://example.com/a'].join('\n') + '\n',
    );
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

describe('C3: clearing or setting start_local on locked race preserves starts_at', () => {
  it('preserves non-null starts_at when clearing start_local and null when setting start_local', async () => {
    writeVenue(dir, 'churchill', 'America/New_York', 'US');
    writeFixtureFile(
      dir,
      'seasons/2027/us-graded.csv',
      [
        RACES_HEADER,
        'past-with-time,Past Time,,churchill,2027-04-10,confirmed,G2,,dirt,1600,false,15:00,https://example.com/t1',
        'past-null-time,Past Null,,churchill,2027-04-10,confirmed,G3,,dirt,1800,false,,https://example.com/t2',
        'fin-with-time,Fin Time,,churchill,2027-06-20,confirmed,G1,,dirt,2000,false,14:00,https://example.com/t3',
        'fin-null-time,Fin Null,,churchill,2027-06-20,confirmed,G2,,dirt,1600,false,,https://example.com/t4',
      ].join('\n') + '\n',
    );
    await importAll(db, dir, { write: true, now: MIDNIGHT_NOW });
    await db.update(raceDays).set({ status: 'finished' }).where(eq(raceDays.slug, 'churchill-2027-06-20'));

    writeFixtureFile(
      dir,
      'seasons/2027/us-graded.csv',
      [
        RACES_HEADER,
        'past-with-time,Past Time,,churchill,2027-04-10,confirmed,G2,,dirt,1600,false,,https://example.com/t1-new',
        'past-null-time,Past Null,,churchill,2027-04-10,confirmed,G3,,dirt,1800,false,16:00,https://example.com/t2-new',
        'fin-with-time,Fin Time,,churchill,2027-06-20,confirmed,G1,,dirt,2000,false,,https://example.com/t3-new',
        'fin-null-time,Fin Null,,churchill,2027-06-20,confirmed,G2,,dirt,1600,false,16:00,https://example.com/t4-new',
      ].join('\n') + '\n',
    );
    const res = await importAll(db, dir, { write: true, now: MIDNIGHT_NOW });
    expect(res.ok).toBe(true);
    expect(res.files.find((f) => f.file === 'seasons/2027/us-graded.csv')?.changed).toBe(4);

    const rows = await db
      .select({ slug: raceSeries.slug, startsAt: races.startsAt })
      .from(races)
      .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id));
    const bySlug = new Map(rows.map((r) => [r.slug, r.startsAt?.toISOString() ?? null]));
    expect(bySlug.get('past-with-time')).toBe('2027-04-10T19:00:00.000Z');
    expect(bySlug.get('past-null-time')).toBeNull();
    expect(bySlug.get('fin-with-time')).toBe('2027-06-20T18:00:00.000Z');
    expect(bySlug.get('fin-null-time')).toBeNull();
  });
});

describe('C4: 0-race past on_sale race_days row', () => {
  it('preserves first_race_at when importing a race into an existing 0-race past on_sale day', async () => {
    writeVenue(dir, 'tokyo', 'Asia/Tokyo', 'JP');
    await importAll(db, dir, { write: true, now: MIDNIGHT_NOW });
    const [venue] = await db.select().from(venues).where(eq(venues.slug, 'tokyo'));
    const frozenAt = new Date('2027-04-10T02:00:00.000Z');
    await db.insert(raceDays).values({
      slug: 'tokyo-2027-04-10',
      venueId: venue!.id,
      onDate: '2027-04-10',
      firstRaceAt: frozenAt,
      timeEstimated: true,
      status: 'on_sale',
      dateStatus: 'confirmed',
    });

    writeFixtureFile(
      dir,
      seasonFileFor('JP'),
      [RACES_HEADER, 'late-add,Late Add,,tokyo,2027-04-10,confirmed,G1,,turf,2000,false,07:00,https://example.com/la'].join('\n') + '\n',
    );
    const res = await importAll(db, dir, { write: true, now: MIDNIGHT_NOW });
    expect(res.ok).toBe(true);

    const [dayAfter] = await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2027-04-10'));
    expect(dayAfter?.firstRaceAt.toISOString()).toBe(frozenAt.toISOString());
  });
});

describe('integration matrix: 0-race days across statuses', () => {
  it('respects lock status across statuses for 0-race days during import', async () => {
    writeVenue(dir, 'tokyo', 'Asia/Tokyo', 'JP');
    await importAll(db, dir, { write: true, now: MIDNIGHT_NOW });
    const [venue] = await db.select().from(venues).where(eq(venues.slug, 'tokyo'));
    const cases: Array<{ slug: string; onDate: string; status: RaceDayStatus; shouldLock: boolean }> = [
      { slug: 'd1', onDate: '2027-04-29', status: 'draft', shouldLock: true },
      { slug: 'd2', onDate: '2027-05-02', status: 'finished', shouldLock: true },
      { slug: 'd3', onDate: '2027-05-01', status: 'closed', shouldLock: false },
      { slug: 'd4', onDate: '2027-05-03', status: 'cancelled', shouldLock: false },
    ];
    for (const c of cases) {
      await db.insert(raceDays).values({
        slug: `tokyo-${c.onDate}`,
        venueId: venue!.id,
        onDate: c.onDate,
        firstRaceAt: new Date(`${c.onDate}T05:00:00.000Z`),
        timeEstimated: true,
        status: c.status,
        dateStatus: 'confirmed',
      });
    }
    writeFixtureFile(
      dir,
      'seasons/2027/jra-graded.csv',
      [
        RACES_HEADER,
        ...cases.map(
          (c) => `${c.slug},${c.slug},,tokyo,${c.onDate},confirmed,G1,,turf,2000,false,07:00,https://example.com/${c.slug}`,
        ),
      ].join('\n') + '\n',
    );
    expect((await importAll(db, dir, { write: true, now: MIDNIGHT_NOW })).ok).toBe(true);

    for (const c of cases) {
      const [row] = await db.select().from(raceDays).where(eq(raceDays.slug, `tokyo-${c.onDate}`));
      // 07:00 Tokyo = previous day 22:00 UTC
      const unlockedExpected = new Date(`${c.onDate}T07:00:00+09:00`).toISOString();
      expect(row?.firstRaceAt.toISOString(), `${c.status} ${c.onDate}`).toBe(
        c.shouldLock ? `${c.onDate}T05:00:00.000Z` : unlockedExpected,
      );
    }
  });
});
