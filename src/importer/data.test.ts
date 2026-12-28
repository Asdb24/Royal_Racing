import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays, raceSeries, races, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { importAll } from './plan';

const DATA_DIR = path.resolve(import.meta.dirname, '../../data');

async function countVenues(db: Db, filter: { organiser: 'JRA' | 'NAR' | 'US' }): Promise<number> {
  return (await db.select().from(venues).where(eq(venues.organiser, filter.organiser))).length;
}

async function countRaces(db: Db, sourceGroup: string): Promise<number> {
  const rows = await db.select({ sourceGroup: races.sourceGroup }).from(races);
  return rows.filter((r) => r.sourceGroup === sourceGroup).length;
}

async function gradesOf(
  db: Db,
  sourceGroup: string,
  opts?: { obstacle?: boolean },
): Promise<Record<string, number>> {
  const rows = await db
    .select({
      sourceGroup: races.sourceGroup,
      obstacle: races.obstacle,
      grade: races.grade,
    })
    .from(races);
  const counts: Record<string, number> = {};
  for (const r of rows) {
    if (r.sourceGroup !== sourceGroup) continue;
    if (opts?.obstacle !== undefined && r.obstacle !== opts.obstacle) continue;
    counts[r.grade] = (counts[r.grade] ?? 0) + 1;
  }
  return counts;
}

async function findRace(db: Db, slug: string) {
  const [row] = await db
    .select({
      slug: raceSeries.slug,
      nameEn: raceSeries.nameEn,
      nameJa: raceSeries.nameJa,
      venue: venues.slug,
      onDate: raceDays.onDate,
      dateStatus: races.dateStatus,
      raceDayDateStatus: raceDays.dateStatus,
      grade: races.grade,
      pendingGrade: races.pendingGrade,
      surface: races.surface,
      distanceM: races.distanceM,
      obstacle: races.obstacle,
    })
    .from(races)
    .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
    .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(and(eq(races.season, 2027), eq(raceSeries.slug, slug)));
  return row;
}

async function weekday(db: Db, slug: string): Promise<number> {
  const race = await findRace(db, slug);
  const [y, m, d] = race!.onDate.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
}

describe('2027 season data import', () => {
  let db: Db;

  beforeAll(async () => {
    db = await createTestDb();
    const report = await importAll(db, DATA_DIR, { write: true });
    expect(report.ok).toBe(true);
  }, 30_000);

  it('imports all 25 Japanese venues and 2 US venues', async () => {
    expect(await countVenues(db, { organiser: 'JRA' })).toBe(10);
    expect(await countVenues(db, { organiser: 'NAR' })).toBe(15);
    expect(await countVenues(db, { organiser: 'US' })).toBe(2);
  });

  it.each([
    ['jra-graded', 141],
    ['jra-listed', 62],
    ['nar-dirt', 46],
    ['us-graded', 2],
  ])('%s has %i races', async (group, expected) => {
    expect(await countRaces(db, group)).toBe(expected);
  });

  it('matches JRA flat and jump grade breakdown', async () => {
    expect(await gradesOf(db, 'jra-graded', { obstacle: false })).toEqual({
      G1: 24,
      G2: 38,
      G3: 68,
      L: 1,
    });
    expect(await gradesOf(db, 'jra-graded', { obstacle: true })).toEqual({
      G1: 2,
      G2: 3,
      G3: 5,
    });
  });

  it('matches NAR dirt grade breakdown', async () => {
    expect(await gradesOf(db, 'nar-dirt')).toEqual({
      G1: 13,
      G2: 12,
      G3: 21,
    });
  });

  it.each([
    ['kentucky-derby', 'churchill-downs', '2027-05-01'],
    ['tokyo-yushun', 'tokyo', '2027-05-30'],
    ['belmont-stakes', 'belmont-park', '2027-06-05'],
    ['arima-kinen', 'nakayama', '2027-12-26'],
  ])('%s has the confirmed venue and date', async (race, venue, date) => {
    expect(await findRace(db, race)).toMatchObject({
      venue,
      onDate: date,
      dateStatus: 'confirmed',
    });
  });

  it('stores Capital Stakes on Monday 2027-11-29 as L pending G3', async () => {
    expect(await weekday(db, 'capital-stakes')).toBe(1);
    expect(await findRace(db, 'capital-stakes')).toMatchObject({
      grade: 'L',
      pendingGrade: 'G3',
    });
  });

  it.each(['tokyo-2027-06-20', 'nakayama-2027-12-26'])(
    'marks race day %s tentative when it includes a tentative listed race',
    async (daySlug) => {
      const [day] = await db.select().from(raceDays).where(eq(raceDays.slug, daySlug));
      expect(day?.dateStatus).toBe('tentative');
    },
  );

  it.each([
    ['fairy-stakes', 'フェアリーステークス'],
    ['epsom-cup', 'エプソムカップ'],
    ['keisei-hai-autumn-handicap', '京成杯オータムハンデキャップ'],
    ['american-jockey-club-cup', 'アメリカジョッキークラブカップ'],
    ['lord-derby-challenge-trophy', 'ダービー卿チャレンジトロフィー'],
    ['hanshin-juvenile-fillies', '阪神ジュベナイルフィリーズ'],
    ['nhk-mile-cup', 'NHKマイルカップ'],
    ['bsn-sho', 'BSN賞'],
    ['jbc-classic', 'JBCクラシック'],
    ['jbc-nisai-yushun', 'JBC2歳優駿'],
    ['zen-nippon-nisai-yushun', '全日本2歳優駿'],
    ['hakodate-nisai-stakes', '函館2歳ステークス'],
    ['paradise-stakes', 'パラダイスステークス'],
    ['radio-nikkei-sho', 'ラジオNIKKEI賞'],
    ['cbc-sho', 'CBC賞'],
  ])('normalizes Japanese name for %s to %s', async (slug, expectedJa) => {
    expect((await findRace(db, slug))?.nameJa).toBe(expectedJa);
  });

  it('reports zero changes on re-import of real data', async () => {
    const second = await importAll(db, DATA_DIR, { write: true });
    expect(second.ok).toBe(true);
    expect(
      second.files.every((f) => f.added === 0 && f.changed === 0 && f.missing.length === 0),
    ).toBe(true);
  }, 30_000);
});
