import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { importPreviews, users } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import type { Viewer } from '@/modules/identity';
import { cleanupImportPreviews } from '@/modules/outbox';
import { commitCsvImport, previewCsvImport } from './index';

let pgDb: PgTestDb;
let db: Db;
let adminA: Viewer;
let adminB: Viewer;

const VENUE_HEADER = 'slug,name_en,name_ja,country,region,timezone,lat,lng,surface,direction,discipline,organiser,status,circumference_m,source_url';

function venueCsv(slug: string): Uint8Array {
  return new TextEncoder().encode(
    `${VENUE_HEADER}\n${slug},Venue ${slug},,JP,Tokyo,Asia/Tokyo,35.66,139.48,turf,left,gallop,JRA,active,2083,https://example.com/${slug}\n`,
  );
}

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

afterAll(async () => {
  await pgDb.drop();
});

beforeEach(async () => {
  vi.useRealTimers();
  await db.execute(sql`TRUNCATE TABLE import_previews, imports, seats, stands, venues RESTART IDENTITY CASCADE`);
  await db.insert(users).values([
    { id: 'u-cln-a', name: 'Clean A', email: 'clna@example.com', emailVerified: true, role: 'admin', locale: 'en' },
    { id: 'u-cln-b', name: 'Clean B', email: 'clnb@example.com', emailVerified: true, role: 'admin', locale: 'en' },
  ]).onConflictDoUpdate({ target: users.id, set: { role: sql`excluded.role` } });
  adminA = { id: 'u-cln-a', name: 'Clean A', email: 'clna@example.com', emailVerified: true, role: 'admin', locale: 'en' };
  adminB = { id: 'u-cln-b', name: 'Clean B', email: 'clnb@example.com', emailVerified: true, role: 'admin', locale: 'en' };
});

describe('import_previews lifecycle and cleanup', () => {
  it('clears csv_content on commit while preserving hash and summary, and returns ALREADY_USED on retry', async () => {
    const p = await previewCsvImport(db, adminA, {
      datasetType: 'venues', originalFilename: 'v.csv', bytes: venueCsv('cln-commit'),
    });
    if (!p.ok || !p.value.previewToken || !p.value.contentHash) throw new Error('expected preview');
    const c = await commitCsvImport(db, adminA, {
      previewToken: p.value.previewToken, expectedHash: p.value.contentHash,
    });
    expect(c.ok).toBe(true);

    const [row] = await db.select().from(importPreviews).where(eq(importPreviews.token, p.value.previewToken));
    expect(row?.consumedAt).toBeInstanceOf(Date);
    expect(row?.csvContent).toBeNull();
    expect(row?.contentHash).toBe(p.value.contentHash);
    expect(row?.summary.added).toBe(1);

    const retry = await commitCsvImport(db, adminA, {
      previewToken: p.value.previewToken, expectedHash: p.value.contentHash,
    });
    expect(retry).toEqual({ ok: false, error: 'ALREADY_USED' });
  });

  it('caps active previews at 5 per admin (evicting oldest) without affecting other admins', async () => {
    const tokensA: string[] = [];
    for (let i = 1; i <= 7; i++) {
      const p = await previewCsvImport(db, adminA, {
        datasetType: 'venues', originalFilename: `a-${i}.csv`, bytes: venueCsv(`a-${i}`),
      });
      if (!p.ok || !p.value.previewToken) throw new Error(`expected preview ${i}`);
      tokensA.push(p.value.previewToken);
    }
    const pB = await previewCsvImport(db, adminB, {
      datasetType: 'venues', originalFilename: 'b.csv', bytes: venueCsv('b-1'),
    });
    if (!pB.ok || !pB.value.previewToken) throw new Error('expected preview B');

    const rowsA = await db.select().from(importPreviews).where(eq(importPreviews.actorId, adminA.id));
    expect(rowsA.map((r) => r.token).sort()).toEqual(tokensA.slice(2).sort());
    const rowsB = await db.select().from(importPreviews).where(eq(importPreviews.actorId, adminB.id));
    expect(rowsB.map((r) => r.token)).toEqual([pB.value.previewToken]);
  });
});

describe('import_previews DB clock and batch cleanup', () => {
  it('uses database clock_timestamp() for created_at and expires_at instead of web server Date', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(new Date('2010-01-01T00:00:00Z').getTime());
    const dbNowRows = (await db.execute(sql`SELECT clock_timestamp() AS now`)) as unknown as { rows: Array<{ now: Date | string }> };
    const dbNowMs = new Date(dbNowRows.rows[0]!.now).getTime();

    const p = await previewCsvImport(db, adminA, {
      datasetType: 'venues', originalFilename: 'clock.csv', bytes: venueCsv('clock-v'),
    });
    vi.restoreAllMocks();
    if (!p.ok || !p.value.previewToken) throw new Error('expected preview');
    const [row] = await db.select().from(importPreviews).where(eq(importPreviews.token, p.value.previewToken));
    expect(Math.abs(row!.createdAt.getTime() - dbNowMs)).toBeLessThan(60_000);
    expect(row!.expiresAt.getTime() - row!.createdAt.getTime()).toBe(30 * 60_000);
  });

  it('deletes expired and >24h consumed previews in batches while keeping active and recent consumed rows', async () => {
    const base = {
      actorId: adminA.id, datasetType: 'venues', fileName: 'venues.csv', originalFilename: 'v.csv',
      contentHash: 'h', dbStateHash: 's', retireMissing: false, overwriteAdminEdits: false,
      summary: { file: 'venues.csv', added: 1, changed: 0, unchanged: 0, missing: [], totalRows: 1 },
    };
    await db.insert(importPreviews).values([
      { ...base, token: 'tok-expired-1', csvContent: 'a', createdAt: sql`clock_timestamp() - interval '2 hours'`, expiresAt: sql`clock_timestamp() - interval '1 hour'` },
      { ...base, token: 'tok-expired-2', csvContent: 'b', createdAt: sql`clock_timestamp() - interval '2 hours'`, expiresAt: sql`clock_timestamp() - interval '30 minutes'` },
      { ...base, token: 'tok-old-used', csvContent: null, createdAt: sql`clock_timestamp() - interval '30 hours'`, expiresAt: sql`clock_timestamp() - interval '29 hours'`, consumedAt: sql`clock_timestamp() - interval '25 hours'` },
      { ...base, token: 'tok-recent-used', csvContent: null, createdAt: sql`clock_timestamp() - interval '2 hours'`, expiresAt: sql`clock_timestamp() - interval '1 hour'`, consumedAt: sql`clock_timestamp() - interval '1 hour'` },
      { ...base, token: 'tok-active', csvContent: 'c', createdAt: sql`clock_timestamp()`, expiresAt: sql`clock_timestamp() + interval '30 minutes'` },
    ]);

    expect(await cleanupImportPreviews(db, 2)).toBe(2);
    expect(await cleanupImportPreviews(db, 10)).toBe(1);
    const remaining = await db.select({ token: importPreviews.token }).from(importPreviews);
    expect(remaining.map((r) => r.token).sort()).toEqual(['tok-active', 'tok-recent-used']);
  });
});
