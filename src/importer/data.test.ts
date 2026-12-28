import path from 'node:path';
import { and, eq, inArray, or } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays, raceSeries, races, stands, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { importAll } from './plan';

const DATA_DIR = path.resolve(import.meta.dirname, '../../data');

async function countByOrganiser(db: Db, organiser: 'JRA' | 'NAR' | 'US'): Promise<number> {
  return (await db.select().from(venues).where(eq(venues.organiser, organiser))).length;
}

async function countRaces(db: Db, sourceGroup: string): Promise<number> {
  const rows = await db.select({ sourceGroup: races.sourceGroup }).from(races);
  return rows.filter((r) => r.sourceGroup === sourceGroup).length;
}

async function gradesOf(
  db: Db,
  filter: { sourceGroup?: string; obstacle?: boolean; country?: 'US' | 'JP' },
): Promise<Record<string, number>> {
  const rows = await db
    .select({
      sourceGroup: races.sourceGroup,
      obstacle: races.obstacle,
      grade: races.grade,
      country: venues.country,
    })
    .from(races)
    .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id));

  const counts: Record<string, number> = {};
  for (const r of rows) {
    if (filter.sourceGroup && r.sourceGroup !== filter.sourceGroup) continue;
    if (filter.obstacle !== undefined && r.obstacle !== filter.obstacle) continue;
    if (filter.country && r.country !== filter.country) continue;
    const key = r.grade ?? 'ungraded';
    counts[key] = (counts[key] ?? 0) + 1;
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

let db: Db;

beforeAll(async () => {
  db = await createTestDb();
  const report = await importAll(db, DATA_DIR, { write: true });
  expect(report.ok).toBe(true);
}, 30_000);

describe('2027 real dataset totals and idempotency', () => {
  it('imports exact totals: 1197 races, 156 venues, 760 race days, 624 stands', async () => {
    expect((await db.select({ id: races.id }).from(races)).length).toBe(1197);
    expect((await db.select({ id: venues.id }).from(venues)).length).toBe(156);
    expect((await db.select({ id: raceDays.id }).from(raceDays)).length).toBe(760);
    expect((await db.select({ id: stands.id }).from(stands)).length).toBe(624);
    expect(await countByOrganiser(db, 'JRA')).toBe(10);
    expect(await countByOrganiser(db, 'NAR')).toBe(15);
    expect(await countByOrganiser(db, 'US')).toBe(131);
  });

  it.each([
    ['jra-graded', 141],
    ['jra-listed', 62],
    ['nar-dirt', 47],
    ['nar-local', 202],
    ['banei', 27],
    ['us-graded', 408],
    ['us-listed', 208],
    ['us-harness', 102],
  ])('%s has %i races', async (group, expected) => {
    expect(await countRaces(db, group)).toBe(expected);
  });

  it('matches country and grade breakdowns', async () => {
    expect(await gradesOf(db, { country: 'US' })).toEqual({ G1: 92, G2: 124, G3: 192, L: 208, ungraded: 102 });
    expect(await gradesOf(db, { country: 'JP' })).toEqual({ G1: 39, G2: 53, G3: 94, L: 63, ungraded: 230 });
    expect(await gradesOf(db, { sourceGroup: 'jra-graded', obstacle: false })).toEqual({
      G1: 24,
      G2: 38,
      G3: 68,
      L: 1,
    });
    expect(await gradesOf(db, { sourceGroup: 'jra-graded', obstacle: true })).toEqual({
      G1: 2,
      G2: 3,
      G3: 5,
    });
    expect(await gradesOf(db, { sourceGroup: 'nar-dirt' })).toEqual({ G1: 13, G2: 12, G3: 21, ungraded: 1 });
  });
});

describe('2027 real dataset eligibility and idempotency', () => {
  it('gives closed and suspended venues zero on-sale race days and tracks dual discipline', async () => {
    const inactiveVenues = await db
      .select({ id: venues.id, slug: venues.slug })
      .from(venues)
      .where(or(eq(venues.status, 'closed'), eq(venues.status, 'suspended')));
    expect(inactiveVenues.length).toBeGreaterThan(0);

    const onSaleDays = await db
      .select({ id: raceDays.id })
      .from(raceDays)
      .where(
        and(
          inArray(raceDays.venueId, inactiveVenues.map((v) => v.id)),
          eq(raceDays.status, 'on_sale'),
        ),
      );
    expect(onSaleDays).toHaveLength(0);

    const meadowlandsRaces = await db
      .select({
        discipline: races.discipline,
        venueDiscipline: venues.discipline,
        venueDisciplines: venues.disciplines,
      })
      .from(races)
      .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
      .innerJoin(venues, eq(raceDays.venueId, venues.id))
      .where(eq(venues.slug, 'meadowlands'));
    expect(meadowlandsRaces).toHaveLength(54);
    expect(
      meadowlandsRaces.every(
        (r) =>
          r.discipline === 'harness' &&
          r.venueDiscipline === 'gallop' &&
          r.venueDisciplines.join(';') === 'gallop;harness',
      ),
    ).toBe(true);

    const dualVenues = await db
      .select({ slug: venues.slug, discipline: venues.discipline, disciplines: venues.disciplines })
      .from(venues)
      .where(inArray(venues.slug, ['cal-expo', 'hawthorne', 'meadowlands']));
    expect(dualVenues.sort((a, b) => a.slug.localeCompare(b.slug))).toEqual([
      { slug: 'cal-expo', discipline: 'gallop', disciplines: ['gallop', 'harness'] },
      { slug: 'hawthorne', discipline: 'gallop', disciplines: ['gallop', 'harness'] },
      { slug: 'meadowlands', discipline: 'gallop', disciplines: ['gallop', 'harness'] },
    ]);
  });

  it('reports zero changes on check and re-import of real data', async () => {
    const check = await importAll(db, DATA_DIR, { write: false });
    expect(check.ok).toBe(true);
    expect(check.files.every((f) => f.added === 0 && f.changed === 0 && f.missing.length === 0)).toBe(true);

    const second = await importAll(db, DATA_DIR, { write: true });
    expect(second.ok).toBe(true);
    expect(second.files.every((f) => f.added === 0 && f.changed === 0 && f.missing.length === 0)).toBe(true);
  }, 30_000);
});

describe('2027 anchor dates and Japanese name normalization', () => {
  it.each([
    ['kentucky-derby', 'churchill-downs', '2027-05-01'],
    ['tokyo-yushun', 'tokyo', '2027-05-30'],
    ['belmont-stakes', 'belmont-park', '2027-06-05'],
    ['arima-kinen', 'nakayama', '2027-12-26'],
  ])('%s has the confirmed venue and date', async (race, venue, date) => {
    expect(await findRace(db, race)).toMatchObject({ venue, onDate: date, dateStatus: 'confirmed' });
  });

  it('stores Capital Stakes on Monday 2027-11-29 as L pending G3', async () => {
    expect(await weekday(db, 'capital-stakes')).toBe(1);
    expect(await findRace(db, 'capital-stakes')).toMatchObject({ grade: 'L', pendingGrade: 'G3' });
  });

  it.each(['hakodate-2027-06-27', 'kyoto-2027-10-24', 'churchill-downs-2027-05-01'])(
    'marks race day %s confirmed when it has at least one confirmed race',
    async (daySlug) => {
      const [day] = await db.select().from(raceDays).where(eq(raceDays.slug, daySlug));
      expect(day?.dateStatus).toBe('confirmed');
    },
  );

  it('has zero tentative 2027 race days containing a confirmed race', async () => {
    const tentativeDays = await db
      .select({ id: raceDays.id, slug: raceDays.slug })
      .from(raceDays)
      .where(eq(raceDays.dateStatus, 'tentative'));
    expect(tentativeDays.length).toBeGreaterThan(0);

    const confirmedOnTentative = await db
      .select({ raceDayId: races.raceDayId })
      .from(races)
      .where(
        and(
          inArray(
            races.raceDayId,
            tentativeDays.map((d) => d.id),
          ),
          eq(races.dateStatus, 'confirmed'),
        ),
      );
    expect(confirmedOnTentative).toHaveLength(0);
  });
});

describe('2027 Oguri Cap Kinen', () => {
  it('includes Oguri Cap Kinen at Kasamatsu on 2027-05-27', async () => {
    const [row] = await db
      .select({
        nameEn: raceSeries.nameEn,
        nameJa: raceSeries.nameJa,
        venue: venues.slug,
        onDate: raceDays.onDate,
        dateStatus: races.dateStatus,
        grade: races.grade,
        localGrade: races.localGrade,
        discipline: races.discipline,
        surface: races.surface,
        distanceM: races.distanceM,
        obstacle: races.obstacle,
        sourceUrl: races.sourceUrl,
      })
      .from(races)
      .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
      .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
      .innerJoin(venues, eq(raceDays.venueId, venues.id))
      .where(and(eq(races.season, 2027), eq(raceSeries.slug, 'oguri-cap-kinen')));
    expect(row).toEqual({
      nameEn: 'Oguri Cap Kinen',
      nameJa: 'オグリキャップ記念',
      venue: 'kasamatsu',
      onDate: '2027-05-27',
      dateStatus: 'confirmed',
      grade: null,
      localGrade: null,
      discipline: 'gallop',
      surface: 'dirt',
      distanceM: 1400,
      obstacle: false,
      sourceUrl: 'https://www.jra.go.jp/keiba/program/2027/pdf/bangumi/kouryu.pdf',
    });
  });
});

describe('2027 Japanese name normalization', () => {
  it('stores official Japanese name with popular alias for Tokyo Yushun and others', async () => {
    expect((await findRace(db, 'tokyo-yushun'))?.nameJa).toBe('東京優駿(日本ダービー)');
    expect((await findRace(db, 'yushun-himba'))?.nameJa).toBe('優駿牝馬(オークス)');
    expect((await findRace(db, 'tokyo-sports-hai-nisai-stakes'))?.nameJa).toBe(
      '東京スポーツ杯2歳ステークス(東スポ杯)',
    );
  });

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
});
