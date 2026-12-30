import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { raceDays, raceSeries, venues } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import type { Viewer } from '@/modules/identity';
import { addImportAdmin, encodeCsv, importCsv, previewForCommit, RACE_HEADER, raceRow, VENUE_HEADER, venueRow } from './import-test-fixtures';
import { commitCsvImport, computeDatasetStateHash } from './index';
import { parseCsvUploadBytes } from './parse-upload';

let pgDb: PgTestDb;
let db: Db;
let admin: Viewer;

const SEASON = 2029;
const DERBY_DAY = 'tokyo-2029-05-27';
const STALE = { ok: false, error: 'DATA_CHANGED_SINCE_PREVIEW' };

const derbyFile = encodeCsv(RACE_HEADER, raceRow('derby', 'tokyo', '2029-05-27'));

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

afterAll(async () => {
  await pgDb.drop();
});

beforeEach(async () => {
  await db.execute(sql`TRUNCATE TABLE import_previews, imports, races, race_days, race_series, seats, stands, venues RESTART IDENTITY CASCADE`);
  admin = await addImportAdmin(db, 'u-fresh');
  await importCsv(db, admin, { datasetType: 'venues', bytes: encodeCsv(VENUE_HEADER, venueRow('tokyo'), venueRow('kyoto')) });
  await importCsv(db, admin, { datasetType: 'jra-graded', season: SEASON, bytes: derbyFile });
});

describe('preview of a season file', () => {
  const laterStart = encodeCsv(RACE_HEADER, raceRow('derby', 'tokyo', '2029-05-27', { start: '15:50' }));
  const previewLaterStart = () => previewForCommit(db, admin, { datasetType: 'jra-graded', season: SEASON, bytes: laterStart });

  it.each([
    ['sales of its race day close', () => db.update(raceDays).set({ status: 'closed' }).where(eq(raceDays.slug, DERBY_DAY))],
    ['its race gets another rank', () => db.update(raceSeries).set({ featuredRank: 1 }).where(eq(raceSeries.slug, 'derby'))],
    ['its racecourse is edited', () => db.update(venues).set({ timezone: 'America/New_York' }).where(eq(venues.slug, 'tokyo'))],
    ['a file of another group adds a race to its race day', () => importCsv(db, admin, {
      datasetType: 'jra-listed', season: SEASON, bytes: encodeCsv(RACE_HEADER, raceRow('morning-stakes', 'tokyo', '2029-05-27', { grade: 'L', start: '10:00' })),
    })],
  ])('is out of date once %s', async (_, change) => {
    const preview = await previewLaterStart();
    await change();
    expect(await commitCsvImport(db, admin, preview)).toEqual(STALE);
  });

  it('stays good when only another racecourse, race day or season changes', async () => {
    const preview = await previewLaterStart();
    await db.update(venues).set({ version: sql`version + 1` }).where(eq(venues.slug, 'kyoto'));
    await importCsv(db, admin, {
      datasetType: 'jra-listed', season: SEASON, bytes: encodeCsv(RACE_HEADER, raceRow('kyoto-stakes', 'kyoto', '2029-06-03', { grade: 'L' })),
    });
    await importCsv(db, admin, {
      datasetType: 'jra-graded', season: 2030, bytes: encodeCsv(RACE_HEADER, raceRow('derby', 'tokyo', '2030-05-26')),
    });
    expect((await commitCsvImport(db, admin, preview)).ok).toBe(true);
  });

  it('is out of date when midnight at the racecourse turns the race day into a past one', async () => {
    const parsed = parseCsvUploadBytes(laterStart, 'jra-graded', SEASON);
    if (!parsed.ok) throw new Error('expected a valid file');
    const hashAt = (iso: string) => computeDatasetStateHash(db, 'jra-graded', SEASON, parsed.data, iso);
    const evening = await hashAt('2029-05-27T14:00:00Z');
    expect(await hashAt('2029-05-27T14:59:59Z')).toBe(evening);
    expect(await hashAt('2029-05-27T15:00:00Z')).not.toBe(evening);
  });
});

describe('preview of a racecourse file', () => {
  const file = (tokyo: Parameters<typeof venueRow>[1]) => encodeCsv(VENUE_HEADER, venueRow('tokyo', tokyo), venueRow('kyoto'));
  const sellNothing = () => db.update(raceDays).set({ status: 'closed' }).where(eq(raceDays.slug, DERBY_DAY));

  it('is out of date once a race day changes at a racecourse whose time zone it moves', async () => {
    const preview = await previewForCommit(db, admin, { datasetType: 'venues', bytes: file({ timezone: 'Asia/Seoul' }) });
    await sellNothing();
    expect(await commitCsvImport(db, admin, preview)).toEqual(STALE);
  });

  it('stays good when race days change at racecourses that it leaves alone', async () => {
    const preview = await previewForCommit(db, admin, { datasetType: 'venues', bytes: encodeCsv(VENUE_HEADER, venueRow('tokyo'), venueRow('kyoto'), venueRow('nara')) });
    await sellNothing();
    expect((await commitCsvImport(db, admin, preview)).ok).toBe(true);
  });
});
