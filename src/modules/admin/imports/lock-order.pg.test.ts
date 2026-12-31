import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { queryRows, type Db } from '@/db/client';
import * as schema from '@/db/schema';
import { raceDays, raceDayStands, races, stands, venues } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { loadImportDir } from '@/importer/load';
import { runImport } from '@/importer/orchestrate';
import { updateAdminVenue } from '@/modules/admin/content';
import { changeRaceDayStatus, updateStandPrices } from '@/modules/admin/race-days';
import type { Viewer } from '@/modules/identity';
import {
  addImportAdmin, encodeCsv, importCsv, isStillWaiting, previewForCommit, RACE_HEADER, raceRow, VENUE_HEADER, venueRow, whileAnotherConnectionHolds,
} from './import-test-fixtures';
import { commitCsvImport, previewCsvImport } from './index';

const ADD_ONS_CSV = 'slug,kind,name_en,name_ja,name_vi,price_usd_minor,price_jpy_minor,capacity\n'
  + 'test-parking,parking,Test Parking,テスト駐車券,Ve gui xe thu,2500,2000,120\n';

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
  await db.execute(sql`TRUNCATE TABLE add_ons, import_previews, imports, race_day_stands, races, race_days, race_series, seats, stands, venues RESTART IDENTITY CASCADE`);
  admin = await addImportAdmin(db, 'u-lock-order');
  await importCsv(db, admin, { datasetType: 'venues', bytes: encodeCsv(VENUE_HEADER, venueRow('tokyo'), venueRow('kyoto')) });
  await importCsv(db, admin, {
    datasetType: 'jra-graded', season: 2029,
    bytes: encodeCsv(RACE_HEADER, raceRow('derby', 'tokyo', '2029-05-27')),
  });
});

const lockDay = (slug: string) => (tx: Db) => tx.execute(sql`SELECT id FROM race_days WHERE slug = ${slug} FOR UPDATE`);

const dayVersion = async () =>
  (await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2029-05-27')))[0]!.version;

const expectVenueFree = async () =>
  expect(await queryRows(db, sql`SELECT id FROM venues WHERE slug = 'tokyo' FOR SHARE NOWAIT`)).toHaveLength(1);

function venueInput(country: 'JP' | 'US') {
  return {
    slug: 'tokyo', name_en: 'tokyo Racecourse', name_ja: '', country,
    region: 'Tokyo', timezone: 'Asia/Tokyo', lat: '35.66', lng: '139.48',
    surface: 'turf', direction: 'left', discipline: 'gallop', organiser: 'JRA',
    status: 'active', circumference_m: '2083', source_url: 'https://example.com/tokyo',
  };
}

function venueCsvCountry(country: 'JP' | 'US'): Uint8Array {
  const row = `tokyo,tokyo Racecourse,,${country},Tokyo,Asia/Tokyo,35.66,139.48,turf,left,gallop,JRA,active,2083,https://example.com/tokyo`;
  return encodeCsv(VENUE_HEADER, row, venueRow('kyoto'));
}

describe('NEW-1 and F9 lock ordering on two real PostgreSQL connections', () => {
  it('waits on race_days before locking venues during CLI runImport timezone change', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-pg-new1-'));
    const c2 = await pgDb.pool.connect();
    try {
      fs.writeFileSync(path.join(dir, 'venues.csv'), `${VENUE_HEADER}\n${venueRow('tokyo', { timezone: 'Asia/Seoul' })}\n${venueRow('kyoto')}\n`);
      const c2Db = drizzle(c2, { schema, casing: 'snake_case' }) as unknown as Db;
      await whileAnotherConnectionHolds(pgDb, lockDay('tokyo-2029-05-27'), async (release) => {
        const importJob = runImport(c2Db, loadImportDir(dir), { write: true, allowMissing: false, now: new Date('2026-12-01T00:00:00Z') });
        expect(await isStillWaiting(importJob)).toBe(true);
        await expectVenueFree();
        await release();
        expect((await importJob).ok).toBe(true);
      });
    } finally {
      c2.release();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('runs CLI runImport timezone change and changeRaceDayStatus concurrently without deadlock', async () => {
    const [day] = await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2029-05-27'));
    await db.update(raceDays).set({ status: 'draft' }).where(eq(raceDays.id, day!.id));

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-pg-race-'));
    const [c1, c2] = await Promise.all([pgDb.pool.connect(), pgDb.pool.connect()]);
    try {
      fs.writeFileSync(path.join(dir, 'venues.csv'), `${VENUE_HEADER}\n${venueRow('tokyo', { timezone: 'Asia/Seoul' })}\n${venueRow('kyoto')}\n`);
      const [imp, st] = await Promise.all([
        runImport(drizzle(c1, { schema, casing: 'snake_case' }) as unknown as Db, loadImportDir(dir), { write: true, allowMissing: false, now: new Date('2026-12-01T00:00:00Z') }),
        changeRaceDayStatus(drizzle(c2, { schema, casing: 'snake_case' }) as unknown as Db, admin, { raceDayId: day!.id, from: 'draft', to: 'on_sale' }),
      ]);
      expect(imp.ok).toBe(true);
      expect(st.ok).toBe(true);
    } finally {
      c1.release();
      c2.release();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not block previewCsvImport(retireMissing: true) behind a race_days row lock (F9)', async () => {
    await whileAnotherConnectionHolds(pgDb, lockDay('tokyo-2029-05-27'), async (release) => {
      const preview = previewCsvImport(db, admin, {
        datasetType: 'jra-graded', season: 2029, originalFilename: 'moved.csv', retireMissing: true,
        bytes: encodeCsv(RACE_HEADER, raceRow('oaks', 'kyoto', '2029-05-20')),
      });
      expect(await isStillWaiting(preview)).toBe(false);
      const res = await preview;
      expect(res).toMatchObject({ ok: true, value: { canCommit: true, summary: { added: 1 } } });
      expect(res.ok && res.value.summary.missing).toHaveLength(1);
      await release();
    });
  });
});

describe('lock order of an import with extras on two real PostgreSQL connections', () => {
  it('waits on race_days before locking a renamed venue when extras are imported with it', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-pg-add-ons-'));
    const c2 = await pgDb.pool.connect();
    try {
      fs.writeFileSync(path.join(dir, 'venues.csv'), `${VENUE_HEADER}\n${venueRow('tokyo').replace('tokyo Racecourse', 'Renamed Racecourse')}\n${venueRow('kyoto')}\n`);
      fs.writeFileSync(path.join(dir, 'add-ons.csv'), ADD_ONS_CSV);
      const c2Db = drizzle(c2, { schema, casing: 'snake_case' }) as unknown as Db;
      await whileAnotherConnectionHolds(pgDb, lockDay('tokyo-2029-05-27'), async (release) => {
        const importJob = runImport(c2Db, loadImportDir(dir), { write: true, allowMissing: false, overwriteAdminEdits: true, now: new Date('2026-12-01T00:00:00Z') });
        expect(await isStillWaiting(importJob)).toBe(true);
        await expectVenueFree();
        await release();
        expect((await importJob).ok).toBe(true);
      });
      const [tokyo] = await db.select().from(venues).where(eq(venues.slug, 'tokyo'));
      expect(tokyo!.nameEn).toBe('Renamed Racecourse');
    } finally {
      c2.release();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

async function clearVenueStandPricesAndRaces(venueId: number): Promise<void> {
  await db.delete(raceDayStands).where(eq(raceDayStands.venueId, venueId));
  await db.delete(races);
}

describe('NEW-2 venue country change and updateStandPrices on two real PostgreSQL connections', () => {
  it('waits on race_days before locking venues for country-only updateAdminVenue and CSV commitCsvImport', async () => {
    const [tokyo] = await db.select().from(venues).where(eq(venues.slug, 'tokyo'));
    const versionBefore = await dayVersion();
    // Clear auto-seeded prices and races so country change can proceed while still locking race_days.
    await clearVenueStandPricesAndRaces(tokyo!.id);
    const c2 = await pgDb.pool.connect();
    try {
      const c2Db = drizzle(c2, { schema, casing: 'snake_case' }) as unknown as Db;
      await whileAnotherConnectionHolds(pgDb, lockDay('tokyo-2029-05-27'), async (release) => {
        const upd = updateAdminVenue(c2Db, admin, { id: tokyo!.id, expectedVersion: tokyo!.version, input: venueInput('US') });
        expect(await isStillWaiting(upd)).toBe(true);
        await expectVenueFree();
        await release();
        expect((await upd).ok).toBe(true);
      });
      // Switch back to JP via CSV so the file still changes country against the updated row.
      const csvPreview = await previewForCommit(db, admin, { datasetType: 'venues', bytes: venueCsvCountry('JP'), overwriteAdminEdits: true });
      await whileAnotherConnectionHolds(pgDb, lockDay('tokyo-2029-05-27'), async (release) => {
        const commit = commitCsvImport(c2Db, admin, csvPreview);
        expect(await isStillWaiting(commit)).toBe(true);
        await expectVenueFree();
        await release();
        expect((await commit).ok).toBe(true);
      });
      expect(await dayVersion()).toBe(versionBefore + 2);
    } finally {
      c2.release();
    }
  });

  it('serializes concurrent country-only updateAdminVenue and updateStandPrices without 23503 or 40P01', async () => {
    const [tokyo] = await db.select().from(venues).where(eq(venues.slug, 'tokyo'));
    const [day] = await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2029-05-27'));
    const [stand] = await db.select().from(stands).where(eq(stands.venueId, tokyo!.id));
    // Clear auto-seeded prices and races so updateAdminVenue races against inserting the first price row.
    await clearVenueStandPricesAndRaces(tokyo!.id);
    await db.update(raceDays).set({ status: 'draft' }).where(eq(raceDays.id, day!.id));

    const [c1, c2] = await Promise.all([pgDb.pool.connect(), pgDb.pool.connect()]);
    try {
      const [vRes, pRes] = await Promise.all([
        updateAdminVenue(drizzle(c1, { schema, casing: 'snake_case' }) as unknown as Db, admin, {
          id: tokyo!.id, expectedVersion: tokyo!.version, input: venueInput('US'),
        }),
        updateStandPrices(drizzle(c2, { schema, casing: 'snake_case' }) as unknown as Db, admin, {
          raceDayId: day!.id, expectedVersion: day!.version, prices: [{ standId: stand!.id, priceMinor: 5000 }],
        }),
      ]);
      expect(vRes.ok || pRes.ok).toBe(true);
      if (!vRes.ok) {
        expect(typeof vRes.error === 'object' && vRes.error.code === 'TRANSITION_BLOCKED').toBe(true);
      }
      if (!pRes.ok) {
        expect(typeof pRes.error === 'object' && pRes.error.code === 'STALE').toBe(true);
      }
      const [vAfter] = await db.select().from(venues).where(eq(venues.id, tokyo!.id));
      const priced = await db.select().from(raceDayStands).where(eq(raceDayStands.raceDayId, day!.id));
      for (const row of priced) expect(row.currency).toBe(vAfter!.currency);
    } finally {
      c1.release();
      c2.release();
    }
  });
});
