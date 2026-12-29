import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { horses, importPreviews, users, venues } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import type { Viewer } from '@/modules/identity';
import { commitCsvImport, parseCsvUploadBytes, previewCsvImport } from './index';

let pgDb: PgTestDb;
let db: Db;
let adminA: Viewer;
let adminB: Viewer;

const VENUE_HEADER = 'slug,name_en,name_ja,country,region,timezone,lat,lng,surface,direction,discipline,organiser,status,circumference_m,source_url';
const HORSE_HEADER = 'slug,name,name_ja,country,foaled_year,sex,starts,wins,record_as_of,active,legend,silk_pattern,silk_color_a,silk_color_b,source_url';
const RACE_HEADER = 'slug,name_en,name_ja,venue_slug,on_date,date_status,grade,pending_grade,local_grade,surface,distance_m,obstacle,start_local,source_url';

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

afterAll(async () => {
  await pgDb.drop();
});

beforeEach(async () => {
  await db.execute(sql`TRUNCATE TABLE import_previews, imports, races, race_days, race_series, horses, seats, stands, venues RESTART IDENTITY CASCADE`);
  await db.insert(users).values([
    { id: 'u-edge-a', name: 'Edge A', email: 'edgea@example.com', emailVerified: true, role: 'admin', locale: 'en' },
    { id: 'u-edge-b', name: 'Edge B', email: 'edgeb@example.com', emailVerified: true, role: 'admin', locale: 'en' },
  ]).onConflictDoUpdate({ target: users.id, set: { role: sql`excluded.role` } });
  adminA = { id: 'u-edge-a', name: 'Edge A', email: 'edgea@example.com', emailVerified: true, role: 'admin', locale: 'en' };
  adminB = { id: 'u-edge-b', name: 'Edge B', email: 'edgeb@example.com', emailVerified: true, role: 'admin', locale: 'en' };
});

describe('CSV import edge cases', () => {
  it('lets only one of two admins commit concurrent venue previews and clears only winner csv_content', async () => {
    const csv = new TextEncoder().encode(
      `${VENUE_HEADER}\ntokyo,Tokyo Racecourse,,JP,Tokyo,Asia/Tokyo,35.66,139.48,turf,left,gallop,JRA,active,2083,https://example.com/t\n`,
    );
    const pA = await previewCsvImport(db, adminA, { datasetType: 'venues', originalFilename: 'a.csv', bytes: csv });
    const pB = await previewCsvImport(db, adminB, { datasetType: 'venues', originalFilename: 'b.csv', bytes: csv });
    if (!pA.ok || !pB.ok || !pA.value.previewToken || !pB.value.previewToken) throw new Error('expected previews');

    const [rA, rB] = await Promise.all([
      commitCsvImport(db, adminA, { previewToken: pA.value.previewToken, expectedHash: pA.value.contentHash! }),
      commitCsvImport(db, adminB, { previewToken: pB.value.previewToken, expectedHash: pB.value.contentHash! }),
    ]);
    expect([rA, rB].filter((r) => r.ok)).toHaveLength(1);
    expect([rA, rB].filter((r) => !r.ok && r.error === 'DATA_CHANGED_SINCE_PREVIEW')).toHaveLength(1);
    const winToken = rA.ok ? pA.value.previewToken : pB.value.previewToken;
    const loseToken = rA.ok ? pB.value.previewToken : pA.value.previewToken;
    const [winRow] = await db.select().from(importPreviews).where(eq(importPreviews.token, winToken));
    const [loseRow] = await db.select().from(importPreviews).where(eq(importPreviews.token, loseToken));
    expect(winRow?.csvContent).toBeNull();
    expect(loseRow?.consumedAt).toBeNull();
    expect(await db.select().from(venues)).toHaveLength(1);
  });

  it('rejects valid header with 0 data rows using NO_DATA_ROWS', () => {
    const res = parseCsvUploadBytes(new TextEncoder().encode(`${VENUE_HEADER}\n`), 'venues');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errors[0]?.code).toBe('NO_DATA_ROWS');
  });

  it('handles mixed CRLF/LF endings with accurate physical line numbers', () => {
    const mixedValid = `${VENUE_HEADER}\r\ntokyo,"Tokyo\nCourse",,JP,Tokyo,Asia/Tokyo,35.66,139.48,turf,left,gallop,JRA,active,2083,https://example.com/t\n`;
    expect(parseCsvUploadBytes(new TextEncoder().encode(mixedValid), 'venues').ok).toBe(true);

    const mixedBad = `${mixedValid}\r\nbad,Bad,,JP,Tokyo,Asia/Tokyo,35.66,139.48,turf,left,gallop,JRA,active,-1,https://example.com/b\n`;
    const res = parseCsvUploadBytes(new TextEncoder().encode(mixedBad), 'venues');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errors[0]).toMatchObject({ code: 'FIELD_VALIDATION', line: 5 });
  });

  it('accepts BOM on plain, BOM-before-quoted, and BOM-inside-quoted first column header', () => {
    const body = 'tokyo,Tokyo,,JP,Tokyo,Asia/Tokyo,35.66,139.48,turf,left,gallop,JRA,active,2083,https://example.com/t\n';
    for (const prefix of ['\uFEFFslug', '\uFEFF"slug"', '"\uFEFFslug"']) {
      const rest = VENUE_HEADER.slice('slug'.length);
      const res = parseCsvUploadBytes(new TextEncoder().encode(`${prefix}${rest}\n${body}`), 'venues');
      expect(res.ok, `BOM variant ${JSON.stringify(prefix)}`).toBe(true);
    }
  });
});

describe('CSV import XSS and season year guards', () => {
  it('stores <script> text as raw inert text and rejects <script> in source_url', async () => {
    const badUrl = `${HORSE_HEADER}\nxs1,Safe,,JP,2021,horse,5,2,2026-01-01,true,false,chevron,#14553A,#FFFFFF,<script>alert(1)</script>\n`;
    const badRes = parseCsvUploadBytes(new TextEncoder().encode(badUrl), 'horses');
    expect(badRes.ok).toBe(false);
    if (!badRes.ok) expect(badRes.errors[0]).toMatchObject({ code: 'FIELD_VALIDATION', column: 'source_url' });

    const textScript = `${HORSE_HEADER}\nxs2,<script>alert(1)</script>,,JP,2021,horse,5,2,2026-01-01,true,false,chevron,#14553A,#FFFFFF,https://example.com/h\n`;
    const p = await previewCsvImport(db, adminA, { datasetType: 'horses', originalFilename: 'xss.csv', bytes: new TextEncoder().encode(textScript) });
    if (!p.ok || !p.value.previewToken) throw new Error('expected preview');
    expect((await commitCsvImport(db, adminA, { previewToken: p.value.previewToken, expectedHash: p.value.contentHash! })).ok).toBe(true);
    expect((await db.select().from(horses))[0]?.name).toBe('<script>alert(1)</script>');
  });

  it('rejects season year differing from on_date year with SEASON_YEAR_MISMATCH', () => {
    const csv = `${RACE_HEADER}\nderby,Derby,,tokyo,2027-05-30,confirmed,G1,,,turf,2400,false,15:40,https://example.com/r\n`;
    const res = parseCsvUploadBytes(new TextEncoder().encode(csv), 'jra-graded', 2029);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors[0]).toMatchObject({ code: 'SEASON_YEAR_MISMATCH', line: 2, onDate: '2027-05-30', season: 2029 });
    }
  });
});

describe('CSV import preview freshness', () => {
  it('keeps a season preview good while an unrelated racecourse is edited, and not when its own is', async () => {
    const venueRow = (slug: string) => `${slug},${slug} Racecourse,,JP,Tokyo,Asia/Tokyo,35.66,139.48,turf,left,gallop,JRA,active,2083,https://example.com/${slug}\n`;
    const encode = (text: string) => new TextEncoder().encode(text);
    const seeded = await previewCsvImport(db, adminA, {
      datasetType: 'venues', originalFilename: 'v.csv', bytes: encode(`${VENUE_HEADER}\n${venueRow('tokyo')}${venueRow('kyoto')}`),
    });
    if (!seeded.ok || !seeded.value.previewToken) throw new Error('expected a venue preview');
    await commitCsvImport(db, adminA, { previewToken: seeded.value.previewToken, expectedHash: seeded.value.contentHash! });

    const previewDerby = async () => {
      const csv = `${RACE_HEADER}\nderby,Derby,,tokyo,2029-05-27,confirmed,G1,,,turf,2400,false,15:40,https://example.com/d\n`;
      const preview = await previewCsvImport(db, adminA, { datasetType: 'jra-graded', season: 2029, originalFilename: 'd.csv', bytes: encode(csv) });
      if (!preview.ok || !preview.value.previewToken) throw new Error('expected a season preview');
      return { previewToken: preview.value.previewToken, expectedHash: preview.value.contentHash! };
    };
    const editVenue = (slug: string) => db.update(venues).set({ version: sql`version + 1` }).where(eq(venues.slug, slug));

    const beforeOwnEdit = await previewDerby();
    await editVenue('tokyo');
    expect(await commitCsvImport(db, adminA, beforeOwnEdit)).toEqual({ ok: false, error: 'DATA_CHANGED_SINCE_PREVIEW' });

    const beforeOtherEdit = await previewDerby();
    await editVenue('kyoto');
    expect((await commitCsvImport(db, adminA, beforeOtherEdit)).ok).toBe(true);
  });
});
