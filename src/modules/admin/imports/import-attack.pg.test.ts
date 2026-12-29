import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import {
  auditLogs,
  horses,
  importPreviews,
  imports,
  orders,
  raceDays,
  races,
  raceDayStands,
  seats,
  stands,
  users,
  venues,
} from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { holdSeats } from '@/modules/booking';
import type { Viewer } from '@/modules/identity';
import { settlePayment } from '@/modules/payments';
import { payments } from '@/db/schema';
import { commitCsvImport, previewCsvImport } from './index';

let pgDb: PgTestDb;
let db: Db;
let adminA: Viewer;
let adminB: Viewer;
let buyer: Viewer;

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

afterAll(async () => {
  await pgDb.drop();
});

let minAuditId = 0;

beforeEach(async () => {
  await db.execute(sql`
    TRUNCATE TABLE
      import_previews, imports, invoices, invoice_counters, outbox,
      tickets, refunds, payment_events, payments, seat_claims, order_items, orders,
      race_day_stands, races, race_days, race_series,
      venue_event_horses, venue_events, horse_jockeys, horse_titles, horses, jockeys,
      seats, stands, venues
    RESTART IDENTITY CASCADE
  `);
  await db.insert(users).values([
    { id: 'u-adm-a', name: 'Admin A', email: 'adma@example.com', emailVerified: true, role: 'admin', locale: 'en' },
    { id: 'u-adm-b', name: 'Admin B', email: 'admb@example.com', emailVerified: true, role: 'admin', locale: 'en' },
    { id: 'u-buyer-i', name: 'Buyer', email: 'buyeri@example.com', emailVerified: true, role: 'customer', locale: 'en' },
  ]).onConflictDoUpdate({ target: users.id, set: { role: sql`excluded.role` } });
  const maxRows = (await db.execute(sql`SELECT COALESCE(max(id), 0)::int AS max_id FROM audit_logs`)) as unknown as { rows: Array<{ max_id: number }> };
  minAuditId = Number(maxRows.rows[0]?.max_id ?? 0);
  adminA = { id: 'u-adm-a', name: 'Admin A', email: 'adma@example.com', emailVerified: true, role: 'admin', locale: 'en' };
  adminB = { id: 'u-adm-b', name: 'Admin B', email: 'admb@example.com', emailVerified: true, role: 'admin', locale: 'en' };
  buyer = { id: 'u-buyer-i', name: 'Buyer', email: 'buyeri@example.com', emailVerified: true, role: 'customer', locale: 'en' };
});

const VENUE_CSV = [
  'slug,name_en,name_ja,country,region,timezone,lat,lng,surface,direction,discipline,organiser,status,circumference_m,source_url',
  'tokyo,Tokyo Racecourse,東京競馬場,JP,Tokyo,Asia/Tokyo,35.66,139.48,turf,left,gallop,JRA,active,2083,https://japanracing.jp/tokyo',
].join('\n');

const RACE_HEADER = 'slug,name_en,name_ja,venue_slug,on_date,date_status,grade,pending_grade,local_grade,surface,distance_m,obstacle,start_local,source_url';

function raceCsv(rows: string[]): string {
  return [RACE_HEADER, ...rows].join('\n');
}

describe('CSV import attack & concurrency matrix', () => {
  it('handles BOM, CRLF, quoted commas/newlines, Japanese NFD, formula display safety, and rejects 50MB/binary/NUL', async () => {
    const huge = new Uint8Array(50 * 1024 * 1024);
    const bigRes = await previewCsvImport(db, adminA, {
      datasetType: 'venues', originalFilename: 'huge.csv', bytes: huge,
    });
    expect(bigRes.ok && !bigRes.value.canCommit && bigRes.value.errors[0]?.code === 'FILE_TOO_LARGE').toBe(true);

    const binary = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const binRes = await previewCsvImport(db, adminA, {
      datasetType: 'venues', originalFilename: 'bad.png', bytes: binary,
    });
    expect(binRes.ok && !binRes.value.canCommit && binRes.value.errors[0]?.code === 'INVALID_UTF8').toBe(true);

    const nulCsv = new TextEncoder().encode(`${VENUE_CSV}\u0000`);
    const nulRes = await previewCsvImport(db, adminA, {
      datasetType: 'venues', originalFilename: 'nul.csv', bytes: nulCsv,
    });
    expect(nulRes.ok && !nulRes.value.canCommit && nulRes.value.errors[0]?.code === 'BINARY_FILE').toBe(true);

    const weirdHorseCsv = '\uFEFFslug,name,name_ja,country,foaled_year,sex,starts,wins,record_as_of,active,legend,silk_pattern,silk_color_a,silk_color_b,source_url\r\n'
      + '"nfd-horse","=CMD,""a\r\nb""","カ\u3099リレオ",JP,2021,horse,5,2,2026-12-01,true,false,chevron,#14553A,#FFFFFF,https://example.com/h\r\n';
    const preview = await previewCsvImport(db, adminA, {
      datasetType: 'horses', originalFilename: 'horses.csv', bytes: new TextEncoder().encode(weirdHorseCsv),
    });
    expect(preview.ok && preview.value.canCommit).toBe(true);
    if (!preview.ok || !preview.value.previewToken) return;
    const commit = await commitCsvImport(db, adminA, {
      previewToken: preview.value.previewToken,
      expectedHash: preview.value.contentHash!,
    });
    expect(commit.ok).toBe(true);
    expect(await db.select().from(horses)).toHaveLength(1);
    const [horse] = await db.select().from(horses);
    expect(horse?.nameJa).toBe('ガリレオ');
    expect(horse?.name).toBe('=CMD,"a b"');
  });
});

describe('CSV import commit authorization and rollback guards', () => {
  it('rejects commit when role revoked, wrong actor, expired, wrong hash, double submit, or mid-write disconnect', async () => {
    const p1 = await previewCsvImport(db, adminA, {
      datasetType: 'venues', originalFilename: 'venues.csv', bytes: new TextEncoder().encode(VENUE_CSV),
    });
    if (!p1.ok || !p1.value.previewToken || !p1.value.contentHash) throw new Error('expected preview');

    expect(await commitCsvImport(db, adminB, {
      previewToken: p1.value.previewToken, expectedHash: p1.value.contentHash,
    })).toEqual({ ok: false, error: 'FORBIDDEN' });

    expect(await commitCsvImport(db, adminA, {
      previewToken: p1.value.previewToken, expectedHash: '0'.repeat(64),
    })).toEqual({ ok: false, error: 'HASH_MISMATCH' });

    await db.update(users).set({ role: 'customer' }).where(eq(users.id, adminA.id));
    expect(await commitCsvImport(db, adminA, {
      previewToken: p1.value.previewToken, expectedHash: p1.value.contentHash,
    })).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(await db.select().from(venues)).toHaveLength(0);
    await db.update(users).set({ role: 'admin' }).where(eq(users.id, adminA.id));

    await expect(commitCsvImport(
      db, adminA,
      { previewToken: p1.value.previewToken, expectedHash: p1.value.contentHash },
      { onBeforeCommit: () => { throw new Error('simulated connection drop'); } },
    )).rejects.toThrow('simulated connection drop');
    expect(await db.select().from(venues)).toHaveLength(0);
    expect(await db.select().from(imports)).toHaveLength(0);
    expect(await db.select().from(auditLogs).where(sql`${auditLogs.id} > ${minAuditId}`)).toHaveLength(0);

    const [r1, r2] = await Promise.all([
      commitCsvImport(db, adminA, { previewToken: p1.value.previewToken, expectedHash: p1.value.contentHash }),
      commitCsvImport(db, adminA, { previewToken: p1.value.previewToken, expectedHash: p1.value.contentHash }),
    ]);
    expect([r1, r2].filter((r) => r.ok)).toHaveLength(1);
    expect([r1, r2].filter((r) => !r.ok && r.error === 'ALREADY_USED')).toHaveLength(1);
    expect(await db.select().from(venues)).toHaveLength(1);

    await db.update(importPreviews).set({
      consumedAt: null,
      createdAt: new Date(Date.now() - 40 * 60_000),
      expiresAt: new Date(Date.now() - 5 * 60_000),
    }).where(eq(importPreviews.token, p1.value.previewToken));
    expect(await commitCsvImport(db, adminA, {
      previewToken: p1.value.previewToken, expectedHash: p1.value.contentHash,
    })).toEqual({ ok: false, error: 'EXPIRED' });
  });
});

describe('CSV import parallel serialization and concurrent holdSeats', () => {
  it('serializes two parallel imports and rejects stale state; runs safely alongside concurrent holdSeats', async () => {
    const pv = await previewCsvImport(db, adminA, {
      datasetType: 'venues', originalFilename: 'v.csv', bytes: new TextEncoder().encode(VENUE_CSV),
    });
    if (!pv.ok || !pv.value.previewToken || !pv.value.contentHash) throw new Error('expected venue preview');
    expect((await commitCsvImport(db, adminA, { previewToken: pv.value.previewToken, expectedHash: pv.value.contentHash })).ok).toBe(true);

    const s1 = raceCsv(['tokyo-yushun,Tokyo Yushun,東京優駿,tokyo,2029-05-27,confirmed,G1,,,turf,2400,false,15:40,https://example.com/r1']);
    const pA = await previewCsvImport(db, adminA, { datasetType: 'jra-graded', season: 2029, originalFilename: 's1.csv', bytes: new TextEncoder().encode(s1) });
    const pB = await previewCsvImport(db, adminB, { datasetType: 'jra-graded', season: 2029, originalFilename: 's2.csv', bytes: new TextEncoder().encode(s1) });
    if (!pA.ok || !pB.ok || !pA.value.previewToken || !pB.value.previewToken) throw new Error('expected previews');

    const [cA, cB] = await Promise.all([
      commitCsvImport(db, adminA, { previewToken: pA.value.previewToken, expectedHash: pA.value.contentHash! }),
      commitCsvImport(db, adminB, { previewToken: pB.value.previewToken, expectedHash: pB.value.contentHash! }),
    ]);
    expect([cA, cB].filter((r) => r.ok)).toHaveLength(1);
    expect([cA, cB].filter((r) => !r.ok && r.error === 'DATA_CHANGED_SINCE_PREVIEW')).toHaveLength(1);

    // Concurrent customer holdSeats + settlePayment while admin imports metadata update on the exact same race day.
    const [day] = await db.select().from(raceDays);
    const [stand] = await db.select().from(stands).where(eq(stands.venueId, day!.venueId));
    const [seat] = await db.select().from(seats).where(eq(seats.standId, stand!.id));
    const [standPrice] = await db
      .select()
      .from(raceDayStands)
      .where(sql`${raceDayStands.raceDayId} = ${day!.id} AND ${raceDayStands.standId} = ${stand!.id}`);
    const expectedPrice = standPrice!.priceMinor;

    const s2 = raceCsv(['tokyo-yushun,Tokyo Yushun,東京優駿,tokyo,2029-05-27,confirmed,G1,,,turf,2400,false,15:50,https://example.com/r1']);
    const pC = await previewCsvImport(db, adminA, { datasetType: 'jra-graded', season: 2029, originalFilename: 's2.csv', bytes: new TextEncoder().encode(s2) });
    if (!pC.ok || !pC.value.previewToken) throw new Error('expected pC');

    const [holdRes, impRes] = await Promise.all([
      holdSeats(db, { userId: buyer.id, raceDayId: day!.id, seatIds: [seat!.id], locale: 'ja' }),
      commitCsvImport(db, adminA, { previewToken: pC.value.previewToken, expectedHash: pC.value.contentHash! }),
    ]);
    expect(holdRes.ok).toBe(true);
    expect(impRes.ok).toBe(true);
    if (!holdRes.ok) return;

    await db.insert(payments).values({
      orderId: holdRes.value.orderId,
      gateway: 'simulator',
      gatewayRef: 'sim_conc_imp',
      amountMinor: holdRes.value.totalMinor,
      currency: holdRes.value.currency,
      status: 'open',
    });
    const settleOutcome = await settlePayment(db, {
      gateway: 'simulator',
      eventId: 'ev_conc_imp',
      gatewayRef: 'sim_conc_imp',
      type: 'succeeded',
      amountMinor: holdRes.value.totalMinor,
      currency: holdRes.value.currency,
      chargeRef: 'ch_conc_imp',
      paidAt: new Date(),
    });
    expect(settleOutcome).toBe('PAID');
    expect((await db.select().from(orders))[0]?.totalMinor).toBe(expectedPrice);
    expect(await db.select().from(races)).toHaveLength(1);
  });
});
