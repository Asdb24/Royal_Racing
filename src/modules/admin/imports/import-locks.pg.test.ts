import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { queryRows, type Db } from '@/db/client';
import { auditLogs, importPreviews, raceDays, races, users } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { lockImporter } from '@/importer/lock';
import type { Viewer } from '@/modules/identity';
import {
  addImportAdmin, encodeCsv, importCsv, isStillWaiting, previewForCommit, RACE_HEADER, raceRow, VENUE_HEADER, venueRow, whileAnotherConnectionHolds,
} from './import-test-fixtures';
import { commitCsvImport, getStoredImportPreview, previewCsvImport } from './index';

let pgDb: PgTestDb;
let db: Db;
let admin: Viewer;

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

afterAll(async () => {
  await pgDb.drop();
});

beforeEach(async () => {
  await db.execute(sql`TRUNCATE TABLE import_previews, imports, races, race_days, race_series, seats, stands, venues RESTART IDENTITY CASCADE`);
  admin = await addImportAdmin(db, 'u-locks');
  await importCsv(db, admin, { datasetType: 'venues', bytes: encodeCsv(VENUE_HEADER, venueRow('tokyo'), venueRow('kyoto')) });
  await importCsv(db, admin, {
    datasetType: 'jra-graded', season: 2029,
    bytes: encodeCsv(RACE_HEADER, raceRow('derby', 'tokyo', '2029-05-27'), raceRow('oaks', 'tokyo', '2029-05-20')),
  });
});

const lockDay = (slug: string) => (tx: Db) => tx.execute(sql`SELECT id FROM race_days WHERE slug = ${slug} FOR UPDATE`);

describe('locks of an admin import', () => {
  it('leaves the race days of other seasons alone, even one that is being booked and has an old status', async () => {
    await importCsv(db, admin, { datasetType: 'jra-graded', season: 2030, bytes: encodeCsv(RACE_HEADER, raceRow('derby', 'tokyo', '2030-05-26')) });
    await db.update(raceDays).set({ dateStatus: 'tentative' }).where(eq(raceDays.slug, 'tokyo-2029-05-27'));
    const preview = await previewForCommit(db, admin, {
      datasetType: 'jra-graded', season: 2030, bytes: encodeCsv(RACE_HEADER, raceRow('derby', 'tokyo', '2030-05-26', { start: '15:50' })),
    });
    const waiting = await whileAnotherConnectionHolds(pgDb, lockDay('tokyo-2029-05-27'), async (release) => {
      const commit = commitCsvImport(db, admin, preview);
      const stillWaiting = await isStillWaiting(commit);
      await release();
      expect((await commit).ok).toBe(true);
      return stillWaiting;
    });
    expect(waiting).toBe(false);
  });

  it('waits for a booking before it locks the admin, so the admin can still work', async () => {
    const file = encodeCsv(VENUE_HEADER, venueRow('tokyo', { timezone: 'Asia/Seoul' }), venueRow('kyoto'));
    const preview = await previewForCommit(db, admin, { datasetType: 'venues', bytes: file });
    await whileAnotherConnectionHolds(pgDb, lockDay('tokyo-2029-05-27'), async (release) => {
      const commit = commitCsvImport(db, admin, preview);
      expect(await isStillWaiting(commit)).toBe(true);
      const free = await queryRows(db, sql`SELECT id FROM users WHERE id = ${admin.id} FOR UPDATE NOWAIT`);
      expect(free).toHaveLength(1);
      await release();
      expect((await commit).ok).toBe(true);
    });
  });

  it('checks a file that retires races in a read-only snapshot without blocking behind a running import', async () => {
    await whileAnotherConnectionHolds(pgDb, lockImporter, async (release) => {
      const preview = previewCsvImport(db, admin, {
        datasetType: 'jra-graded', season: 2029, originalFilename: 'derby.csv', retireMissing: true,
        bytes: encodeCsv(RACE_HEADER, raceRow('derby', 'tokyo', '2029-05-27')),
      });
      expect(await isStillWaiting(preview)).toBe(false);
      const result = await preview;
      expect(result.ok && result.value.canCommit).toBe(true);
      await release();
    });
    expect(await db.select().from(races)).toHaveLength(2);
  });
});

describe('preview tokens and the audit trail', () => {
  it('finds no preview for a token that cannot exist', async () => {
    for (const previewToken of ['\u0000', `${'a'.repeat(31)}\u0000`, 'x'.repeat(500)]) {
      expect(await commitCsvImport(db, admin, { previewToken, expectedHash: '0'.repeat(64) })).toEqual({ ok: false, error: 'PREVIEW_NOT_FOUND' });
      expect(await getStoredImportPreview(db, admin, previewToken)).toBeUndefined();
    }
  });

  it('keeps no preview for an admin whose access ended while the file was checked', async () => {
    const before = await db.select().from(importPreviews);
    const demotedDuringCheck = new Proxy(db, {
      get(target, key) {
        if (key !== 'transaction') return Reflect.get(target, key, target);
        return async (work: Parameters<Db['transaction']>[0]) => {
          await target.update(users).set({ role: 'customer' }).where(eq(users.id, admin.id));
          return target.transaction(work);
        };
      },
    });
    // The database keeps at least one admin.
    await addImportAdmin(db, 'u-locks-other');
    const result = await previewCsvImport(demotedDuringCheck, admin, {
      datasetType: 'venues', originalFilename: 'v.csv', bytes: encodeCsv(VENUE_HEADER, venueRow('tokyo'), venueRow('kyoto'), venueRow('nara')),
    });
    expect(result).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(await db.select().from(importPreviews)).toHaveLength(before.length);
  });

  it('records which races were retired and with which options', async () => {
    const preview = await previewForCommit(db, admin, {
      datasetType: 'jra-graded', season: 2029, retireMissing: true, bytes: encodeCsv(RACE_HEADER, raceRow('derby', 'tokyo', '2029-05-27')),
    });
    expect((await commitCsvImport(db, admin, { ...preview, confirmRetireCount: 1 })).ok).toBe(true);
    const [entry] = await db.select().from(auditLogs).orderBy(sql`id DESC`).limit(1);
    expect(entry?.after).toMatchObject({ retired: 1, retiredKeys: ['oaks'], retireMissing: true, overwriteAdminEdits: false });
  });
});
