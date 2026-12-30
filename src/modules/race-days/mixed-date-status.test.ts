import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { raceDays } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { runImport } from '@/importer/orchestrate';
import type { LoadedImportData } from '@/importer/types';
import { querySeasonRaces } from '@/lib/season-queries';
import { getRaceDay, listRaces, projectSeason } from './index';

function emptyImport(): LoadedImportData {
  return {
    venues: null, seasonFiles: [], raceSeries: null, horses: null,
    horseTitles: null, jockeys: null, horseJockeys: null, venueEventFiles: [],
  };
}

const VENUES_DATA: LoadedImportData = {
  ...emptyImport(),
  venues: [{
    line: 2,
    data: {
      slug: 'tokyo', name_en: 'Tokyo Racecourse', name_ja: '東京競馬場', country: 'JP', region: 'Tokyo',
      timezone: 'Asia/Tokyo', lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left',
      discipline: ['gallop'], organiser: 'JRA', status: 'active', circumference_m: 2083,
      source_url: 'https://japanracing.jp/tokyo',
    },
  }],
};

function seasonData(season: number, rows: Array<{ slug: string; onDate: string; dateStatus: 'confirmed' | 'tentative'; start?: string }>): LoadedImportData {
  return {
    ...emptyImport(),
    seasonFiles: [{
      file: `seasons/${season}-jra-graded.csv`,
      season,
      sourceGroup: 'jra-graded',
      rows: rows.map((r, i) => ({
        line: i + 2,
        data: {
          slug: r.slug, name_en: r.slug, name_ja: null, venue_slug: 'tokyo', on_date: r.onDate,
          start_local: r.start ?? '15:40', date_status: r.dateStatus, grade: 'G1', local_grade: null,
          surface: 'turf', distance_m: 2400, obstacle: false, pending_grade: null,
          source_url: `https://japanracing.jp/${r.slug}`,
        },
      })),
    }],
  };
}

describe('mixed race day confirmed rule across importer, projection, and queries', () => {
  it('treats a day with both confirmed and tentative races as confirmed until the last confirmed race retires', async () => {
    const db = await createTestDb();
    await runImport(db, VENUES_DATA, { write: true, allowMissing: false });
    await runImport(db, seasonData(2027, [
      { slug: 'conf-race', onDate: '2027-05-30', dateStatus: 'confirmed', start: '15:40' },
      { slug: 'tent-race', onDate: '2027-05-30', dateStatus: 'tentative', start: '14:00' },
    ]), { write: true, allowMissing: false });

    const [dayRow] = await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2027-05-30'));
    expect(dayRow?.dateStatus).toBe('confirmed');

    const listed = await listRaces(db, { when: 'all', page: 1 });
    expect(listed.items.map((r) => ({ slug: r.slug, dateStatus: r.dateStatus, raceDayDateStatus: r.raceDayDateStatus }))).toEqual([
      { slug: 'conf-race', dateStatus: 'confirmed', raceDayDateStatus: 'confirmed' },
      { slug: 'tent-race', dateStatus: 'tentative', raceDayDateStatus: 'confirmed' },
    ]);

    const seasonPage = await querySeasonRaces(db, { view: 'all', page: 1 }, 2027);
    expect(seasonPage.items.map((r) => ({ slug: r.slug, dateStatus: r.dateStatus, raceDayDateStatus: r.raceDayDateStatus }))).toEqual([
      { slug: 'conf-race', dateStatus: 'confirmed', raceDayDateStatus: 'confirmed' },
      { slug: 'tent-race', dateStatus: 'tentative', raceDayDateStatus: 'confirmed' },
    ]);

    const detail = await getRaceDay(db, 'tokyo-2027-05-30');
    expect(detail?.dateStatus).toBe('confirmed');
    expect(detail?.races.map((r) => ({ slug: r.slug, dateStatus: r.dateStatus }))).toEqual([
      { slug: 'conf-race', dateStatus: 'confirmed' },
      { slug: 'tent-race', dateStatus: 'tentative' },
    ]);

    await runImport(db, seasonData(2027, [
      { slug: 'conf-race', onDate: '2027-05-30', dateStatus: 'confirmed', start: '15:40' },
    ]), { write: true, allowMissing: false, retireMissing: true });
    expect((await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2027-05-30')))[0]?.dateStatus).toBe('confirmed');

    await runImport(db, seasonData(2027, [
      { slug: 'only-tent', onDate: '2027-05-30', dateStatus: 'tentative', start: '14:00' },
    ]), { write: true, allowMissing: false, retireMissing: true });
    expect((await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2027-05-30')))[0]?.dateStatus).toBe('tentative');

    await runImport(db, seasonData(2028, [
      { slug: 'conf-race', onDate: '2028-05-28', dateStatus: 'confirmed', start: '15:40' },
    ]), { write: true, allowMissing: false });
    await projectSeason(db, 2027, 2028);
    const projectedDetail = await getRaceDay(db, 'tokyo-2028-05-28');
    expect(projectedDetail?.dateStatus).toBe('confirmed');
    expect(projectedDetail?.races.find((r) => r.slug === 'only-tent')?.dateStatus).toBe('tentative');
    expect(projectedDetail?.races.find((r) => r.slug === 'conf-race')?.dateStatus).toBe('confirmed');
  });
});
