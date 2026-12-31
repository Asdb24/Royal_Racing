import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays, raceSeries, races, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { importAll } from '@/importer/plan';
import { RACES_HEADER, VENUES_HEADER, writeFixtureFile } from '@/importer/test-fixtures';
import { projectRaceDate, projectSeason } from './index';
import { planSeasonTargetDates } from './project-plan';

let db: Db;
let dir: string;

beforeEach(async () => {
  db = await createTestDb();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-projfix-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

async function findRace(slug: string, season: number) {
  const [row] = await db
    .select({
      slug: raceSeries.slug,
      onDate: raceDays.onDate,
      dateStatus: raceDays.dateStatus,
      firstRaceAt: raceDays.firstRaceAt,
      timeEstimated: raceDays.timeEstimated,
      startsAt: races.startsAt,
    })
    .from(races)
    .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
    .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
    .where(and(eq(raceSeries.slug, slug), eq(races.season, season)));
  return row;
}

describe('item 21: projectRaceDate order independence', () => {
  it('returns identical date regardless of dayDateRules order', () => {
    const a = projectRaceDate('2027-05-01', 2028, {
      country: 'US',
      dayDateRules: ['first-sat-may', 'day-before-first-sat-may'],
    });
    const b = projectRaceDate('2027-05-01', 2028, {
      country: 'US',
      dayDateRules: ['day-before-first-sat-may', 'first-sat-may'],
    });
    expect(a).toBe(b);
    expect(a).toBe('2028-05-06');
  });
});

describe('planSeasonTargetDates data-driven rules and cycle detection', () => {
  it('works with arbitrary non-Triple-Crown slugs and throws on circular anchors', () => {
    const planned = planSeasonTargetDates(
      [
        { venueId: 1, country: 'US', onDate: '2027-05-01', seriesSlug: 'custom-anchor', dateRule: 'first-sat-may' },
        { venueId: 2, country: 'US', onDate: '2027-05-23', seriesSlug: 'custom-followup', dateRule: 'offset-from-anchor', anchorSlug: 'custom-anchor' },
      ],
      2028,
    );
    expect(planned.get('1|2027-05-01')).toBe('2028-05-06');
    expect(planned.get('2|2027-05-23')).toBe('2028-05-28');

    expect(() =>
      planSeasonTargetDates(
        [
          { venueId: 1, country: 'US', onDate: '2027-05-01', seriesSlug: 'loop-a', dateRule: 'offset-from-anchor', anchorSlug: 'loop-b' },
          { venueId: 2, country: 'US', onDate: '2027-05-15', seriesSlug: 'loop-b', dateRule: 'offset-from-anchor', anchorSlug: 'loop-a' },
        ],
        2028,
      ),
    ).toThrow(/loop-a.*loop-b|loop-b.*loop-a/);
  });
});

describe('items 8 & 9: US Triple Crown spacing, neighbor shift, collision resolution, and Dec 25', () => {
  it('preserves Triple Crown gaps, shifts ±3d neighbors, and separates colliding dates deterministically', async () => {
    writeFixtureFile(dir, 'venues.csv', [
      VENUES_HEADER,
      'churchill-downs,Churchill Downs,,US,Kentucky,America/Kentucky/Louisville,38.20294,-85.77003,dirt;turf,left,gallop,US,active,1609,https://www.kentuckyderby.com',
      'pimlico,Pimlico,,US,Maryland,America/New_York,39.354,-76.673,dirt,left,gallop,US,active,1609,https://www.preakness.com',
      'belmont-park,Belmont Park,,US,New York,America/New_York,40.715,-73.722,dirt;turf,left,gallop,US,active,2414,https://www.nyra.com',
      'santa-anita,Santa Anita,,US,California,America/Los_Angeles,34.139,-118.043,dirt;turf,left,gallop,US,active,1609,https://www.santaanita.com',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2027/us-graded.csv', [
      RACES_HEADER,
      'thurby-stakes,Thurby Stakes,,churchill-downs,2027-04-29,confirmed,G3,,dirt,1600,false,16:00,https://example.com/t',
      'kentucky-oaks,Kentucky Oaks,,churchill-downs,2027-04-30,confirmed,G1,,dirt,1811,false,17:51,https://example.com/o',
      'kentucky-derby,Kentucky Derby,,churchill-downs,2027-05-01,confirmed,G1,,dirt,2012,false,18:57,https://example.com/d',
      'william-walker-stakes,William Walker Stakes,,churchill-downs,2027-05-08,tentative,L,,turf,1106,false,16:00,https://example.com/w',
      'black-eyed-susan,Black-Eyed Susan,,pimlico,2027-05-22,tentative,G2,,dirt,1811,false,17:00,https://example.com/bes',
      'preakness-stakes,Preakness Stakes,,pimlico,2027-05-23,confirmed,G1,,dirt,1911,false,18:50,https://example.com/p',
      'belmont-thu,Belmont Thu,,belmont-park,2027-06-03,tentative,G2,,turf,1609,false,16:00,https://example.com/bt',
      'belmont-stakes,Belmont Stakes,,belmont-park,2027-06-05,confirmed,G1,,dirt,2414,false,18:40,https://example.com/b',
      'xmas-mon,Xmas Mon,,santa-anita,2027-12-27,tentative,G1,,dirt,1408,false,16:00,https://example.com/xm',
      'xmas-tue,Xmas Tue,,santa-anita,2027-12-28,tentative,G2,,turf,1609,false,16:00,https://example.com/xt',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'race-series.csv', [
      'slug,featured_rank,date_rule,anchor_slug,source_url',
      'kentucky-derby,1,first-sat-may,,https://www.kentuckyderby.com',
      'kentucky-oaks,,day-before-first-sat-may,,https://www.kentuckyderby.com',
      'preakness-stakes,,offset-from-anchor,kentucky-derby,https://www.preakness.com',
      'belmont-stakes,3,offset-from-anchor,kentucky-derby,https://www.nyra.com',
    ].join('\n') + '\n');
    await importAll(db, dir, { write: true });

    const res = await projectSeason(db, 2027, 2028);
    expect(res.created).toBe(10);

    // Anchor +22d and +35d preserved
    expect((await findRace('kentucky-derby', 2028))?.onDate).toBe('2028-05-06');
    expect((await findRace('preakness-stakes', 2028))?.onDate).toBe('2028-05-28');
    expect((await findRace('belmont-stakes', 2028))?.onDate).toBe('2028-06-10');

    // Neighbors within ±3 days at same venue shift by same delta (+371)
    expect((await findRace('thurby-stakes', 2028))?.onDate).toBe('2028-05-04');
    expect((await findRace('kentucky-oaks', 2028))?.onDate).toBe('2028-05-05');
    expect((await findRace('black-eyed-susan', 2028))?.onDate).toBe('2028-05-27');
    expect((await findRace('belmont-thu', 2028))?.onDate).toBe('2028-06-08');

    // Colliding regular day shifted +7 instead of merging onto Derby Day
    expect((await findRace('william-walker-stakes', 2028))?.onDate).toBe('2028-05-13');

    // Year-end Dec 25 collision resolved inside 2028 without merging or landing on Dec 25
    const xmon = (await findRace('xmas-mon', 2028))?.onDate;
    const xtue = (await findRace('xmas-tue', 2028))?.onDate;
    expect(xmon).not.toBe('2028-12-25');
    expect(xtue).not.toBe('2028-12-25');
    expect(xmon).not.toBe(xtue);
    expect(xmon?.startsWith('2028-')).toBe(true);
    expect(xtue?.startsWith('2028-')).toBe(true);
  });
});

describe('item 5: projecting into an existing target race day with estimated time', () => {
  it('updates firstRaceAt and dateStatus when existing target day has timeEstimated=true', async () => {
    writeFixtureFile(dir, 'venues.csv', [
      VENUES_HEADER,
      'churchill-downs,Churchill Downs,,US,Kentucky,America/Kentucky/Louisville,38.20294,-85.77003,dirt;turf,left,gallop,US,active,1609,https://www.kentuckyderby.com',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2027/us-graded.csv', [
      RACES_HEADER,
      'kentucky-derby,Kentucky Derby,,churchill-downs,2027-05-01,confirmed,G1,,dirt,2012,false,18:57,https://example.com/d',
      'early-stake,Early Stake,,churchill-downs,2027-05-01,tentative,G2,,turf,1800,false,09:30,https://example.com/e',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2028/us-graded.csv', [
      RACES_HEADER,
      'kentucky-derby,Kentucky Derby,,churchill-downs,2028-05-06,confirmed,G1,,dirt,2012,false,18:57,https://example.com/d28',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'race-series.csv', [
      'slug,featured_rank,date_rule,anchor_slug,source_url',
      'kentucky-derby,1,first-sat-may,,https://www.kentuckyderby.com',
    ].join('\n') + '\n');
    await importAll(db, dir, { write: true });

    await projectSeason(db, 2027, 2028);
    const [day28] = await db
      .select()
      .from(raceDays)
      .where(eq(raceDays.slug, 'churchill-downs-2028-05-06'));
    expect(day28?.dateStatus).toBe('confirmed');
    expect(day28?.firstRaceAt.toISOString()).toBe('2028-05-06T13:30:00.000Z');
  });
});

describe('projecting into a target race day an admin edited', () => {
  it('keeps the schedule an admin set on the target day, even with an estimated time', async () => {
    writeFixtureFile(dir, 'venues.csv', [
      VENUES_HEADER,
      'churchill-downs,Churchill Downs,,US,Kentucky,America/Kentucky/Louisville,38.20294,-85.77003,dirt;turf,left,gallop,US,active,1609,https://www.kentuckyderby.com',
    ].join('\n') + '\n');
    const derby = (season: number, date: string) => writeFixtureFile(dir, `seasons/${season}/us-graded.csv`, [
      RACES_HEADER,
      `kentucky-derby,Kentucky Derby,,churchill-downs,${date},confirmed,G1,,dirt,2012,false,18:57,https://example.com/d`,
      ...(season === 2027 ? [`early-stake,Early Stake,,churchill-downs,${date},tentative,G2,,turf,1800,false,09:30,https://example.com/e`] : []),
    ].join('\n') + '\n');
    derby(2027, '2027-05-01');
    derby(2028, '2028-05-06');
    writeFixtureFile(dir, 'race-series.csv', 'slug,featured_rank,date_rule,anchor_slug,source_url\nkentucky-derby,1,first-sat-may,,https://www.kentuckyderby.com\n');
    await importAll(db, dir, { write: true });
    const schedule = { firstRaceAt: new Date('2028-05-06T14:30:00.000Z'), timeEstimated: true, dateStatus: 'tentative' as const };
    await db.update(raceDays).set({ ...schedule, editedByAdminAt: new Date() }).where(eq(raceDays.slug, 'churchill-downs-2028-05-06'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await projectSeason(db, 2027, 2028);
    warnSpy.mockRestore();
    const [day] = await db.select().from(raceDays).where(eq(raceDays.slug, 'churchill-downs-2028-05-06'));
    expect(day).toMatchObject(schedule);
    expect(result.warnings[0]).toContain('churchill-downs-2028-05-06');
    expect(result.warnings[0]).toContain('set by an admin');
    expect(result.warnings[0]).not.toContain('confirmed');
  });
});

describe('item 5: projecting into an existing target race day with confirmed time', () => {

  it('keeps admin-confirmed firstRaceAt (timeEstimated=false) and warns when projected race is earlier', async () => {
    writeFixtureFile(dir, 'venues.csv', [
      VENUES_HEADER,
      'churchill-downs,Churchill Downs,,US,Kentucky,America/Kentucky/Louisville,38.20294,-85.77003,dirt;turf,left,gallop,US,active,1609,https://www.kentuckyderby.com',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2027/us-graded.csv', [
      RACES_HEADER,
      'kentucky-derby,Kentucky Derby,,churchill-downs,2027-05-01,confirmed,G1,,dirt,2012,false,18:57,https://example.com/d',
      'early-stake,Early Stake,,churchill-downs,2027-05-01,tentative,G2,,turf,1800,false,09:30,https://example.com/e',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2028/us-graded.csv', [
      RACES_HEADER,
      'kentucky-derby,Kentucky Derby,,churchill-downs,2028-05-06,confirmed,G1,,dirt,2012,false,18:57,https://example.com/d28',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'race-series.csv', [
      'slug,featured_rank,date_rule,anchor_slug,source_url',
      'kentucky-derby,1,first-sat-may,,https://www.kentuckyderby.com',
    ].join('\n') + '\n');
    await importAll(db, dir, { write: true });
    await db
      .update(raceDays)
      .set({ firstRaceAt: new Date('2028-05-06T14:30:00.000Z'), timeEstimated: false })
      .where(eq(raceDays.slug, 'churchill-downs-2028-05-06'));

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const res = await projectSeason(db, 2027, 2028);
      const [day28] = await db
        .select()
        .from(raceDays)
        .where(eq(raceDays.slug, 'churchill-downs-2028-05-06'));
      expect(day28?.firstRaceAt.toISOString()).toBe('2028-05-06T14:30:00.000Z');
      expect(day28?.timeEstimated).toBe(false);
      expect(day28?.dateStatus).toBe('confirmed');
      expect(res.warnings.length).toBeGreaterThan(0);
      expect(res.warnings[0]).toContain('churchill-downs-2028-05-06');
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });
});

describe('H2 + M6: projectSeason skips draft sources and terminal target days', () => {
  it('creates 0 rows for a source race on a draft race day', async () => {
    writeFixtureFile(dir, 'venues.csv', [
      VENUES_HEADER,
      'churchill-downs,Churchill Downs,,US,Kentucky,America/Kentucky/Louisville,38.20294,-85.77003,dirt;turf,left,gallop,US,active,1609,https://www.kentuckyderby.com',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2027/us-graded.csv', [
      RACES_HEADER,
      'draft-stake,Draft Stake,,churchill-downs,2027-05-01,confirmed,G1,,dirt,2012,false,18:57,https://example.com/d',
    ].join('\n') + '\n');
    await importAll(db, dir, { write: true });
    await db
      .update(raceDays)
      .set({ status: 'draft' })
      .where(eq(raceDays.slug, 'churchill-downs-2027-05-01'));

    const res = await projectSeason(db, 2027, 2028);
    expect(res.created).toBe(0);
    expect(await db.select().from(races).where(eq(races.season, 2028))).toHaveLength(0);
  });

  it('skips terminal cancelled target days with a warning and leaves them unchanged', async () => {
    writeFixtureFile(dir, 'venues.csv', [
      VENUES_HEADER,
      'churchill-downs,Churchill Downs,,US,Kentucky,America/Kentucky/Louisville,38.20294,-85.77003,dirt;turf,left,gallop,US,active,1609,https://www.kentuckyderby.com',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2027/us-graded.csv', [
      RACES_HEADER,
      'kentucky-derby,Kentucky Derby,,churchill-downs,2027-05-01,confirmed,G1,,dirt,2012,false,18:57,https://example.com/d',
      'early-stake,Early Stake,,churchill-downs,2027-05-01,tentative,G2,,turf,1800,false,09:30,https://example.com/e',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2028/us-graded.csv', [
      RACES_HEADER,
      'kentucky-derby,Kentucky Derby,,churchill-downs,2028-05-06,confirmed,G1,,dirt,2012,false,18:57,https://example.com/d28',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'race-series.csv', [
      'slug,featured_rank,date_rule,anchor_slug,source_url',
      'kentucky-derby,1,first-sat-may,,https://www.kentuckyderby.com',
    ].join('\n') + '\n');
    await importAll(db, dir, { write: true });
    await db
      .update(raceDays)
      .set({ status: 'cancelled', dateStatus: 'confirmed' })
      .where(eq(raceDays.slug, 'churchill-downs-2028-05-06'));

    const res = await projectSeason(db, 2027, 2028);
    expect(res.created).toBe(0);
    expect(res.warnings.length).toBeGreaterThan(0);
    expect(res.warnings[0]).toContain('churchill-downs-2028-05-06');
    const [day28] = await db
      .select()
      .from(raceDays)
      .where(eq(raceDays.slug, 'churchill-downs-2028-05-06'));
    expect(day28?.status).toBe('cancelled');
    expect(day28?.dateStatus).toBe('confirmed');
    expect(await db.select().from(races).where(eq(races.season, 2028))).toHaveLength(1);
  });
});

describe('C6: projectSeason handles colliding slug with mismatched on_date cleanly', () => {
  async function seedSlugCollision(status: 'on_sale' | 'cancelled') {
    writeFixtureFile(dir, 'venues.csv', [
      VENUES_HEADER,
      'churchill-downs,Churchill Downs,,US,Kentucky,America/Kentucky/Louisville,38.20294,-85.77003,dirt;turf,left,gallop,US,active,1609,https://www.kentuckyderby.com',
    ].join('\n') + '\n');
    writeFixtureFile(dir, 'seasons/2027/us-graded.csv', [
      RACES_HEADER,
      'spring-stake,Spring Stake,,churchill-downs,2027-05-01,confirmed,G2,,dirt,1800,false,16:00,https://example.com/s',
    ].join('\n') + '\n');
    await importAll(db, dir, { write: true });
    const [venue] = await db.select().from(venues).where(eq(venues.slug, 'churchill-downs'));
    await db.insert(raceDays).values({
      slug: 'churchill-downs-2028-04-29',
      venueId: venue!.id,
      onDate: '2028-04-30',
      firstRaceAt: new Date('2028-04-30T16:00:00Z'),
      timeEstimated: true,
      status,
      dateStatus: 'confirmed',
    });
  }

  it('warns and skips cleanly without throwing when colliding on_sale row has a different on_date', async () => {
    await seedSlugCollision('on_sale');
    const res = await projectSeason(db, 2027, 2028);
    expect(res.created).toBe(0);
    expect(res.warnings.some((w) => w.includes('churchill-downs-2028-04-29') && /collis/i.test(w))).toBe(true);
    expect(await db.select().from(races).where(eq(races.season, 2028))).toHaveLength(0);
    const [colliding] = await db
      .select()
      .from(raceDays)
      .where(eq(raceDays.slug, 'churchill-downs-2028-04-29'));
    expect(colliding?.onDate).toBe('2028-04-30');
    expect(colliding?.status).toBe('on_sale');
  });

  it('emits a collision warning instead of terminal-status warning for terminal colliding row', async () => {
    await seedSlugCollision('cancelled');
    const res = await projectSeason(db, 2027, 2028);
    expect(res.created).toBe(0);
    expect(res.warnings.some((w) => w.includes('churchill-downs-2028-04-29') && /collis/i.test(w))).toBe(true);
    expect(res.warnings.some((w) => /terminal status/i.test(w))).toBe(false);
    expect(await db.select().from(races).where(eq(races.season, 2028))).toHaveLength(0);
  });
});
