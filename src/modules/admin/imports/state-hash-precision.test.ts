import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import type { Db } from '@/db/client';
import { importPreviews, orders, raceDays, users, venueEvents, venues } from '@/db/schema';
import { createTestDbWithClient } from '@/db/testing';
import { runImport } from '@/importer/orchestrate';
import { getInvoiceForViewer } from '@/modules/invoicing';
import { createSimulatorGateway, settlePayment } from '@/modules/payments';
import { queryRows } from '@/db/client';
import type { Viewer } from '@/modules/identity';
import { addImportAdmin, encodeCsv, importCsv, previewForCommit, RACE_HEADER, raceRow, VENUE_HEADER, venueRow } from './import-test-fixtures';
import { commitCsvImport, computeDatasetStateHash } from './index';
import { parseCsvUploadBytes } from './parse-upload';
import { prelockRaceDaysForImport } from './prelock';

let db: Db;
let client: PGlite;
let admin: Viewer;

beforeEach(async () => {
  const setup = await createTestDbWithClient();
  db = setup.db;
  client = setup.client;
  admin = await addImportAdmin(db, 'u-p8a');
  await importCsv(db, admin, { datasetType: 'venues', bytes: encodeCsv(VENUE_HEADER, venueRow('tokyo'), venueRow('kyoto')) });
  await importCsv(db, admin, {
    datasetType: 'jra-graded', season: 2029,
    bytes: encodeCsv(RACE_HEADER, raceRow('derby', 'tokyo', '2029-05-27')),
  });
});

describe('NEW-5 & NEW-6: state hash queries and child-table scoping', () => {
  it('uses a single affected query and sargable join for seasonStateParts', async () => {
    const parsed = parseCsvUploadBytes(encodeCsv(RACE_HEADER, raceRow('derby', 'tokyo', '2029-05-27')), 'jra-graded', 2029);
    if (!parsed.ok) throw new Error('parse failed');
    const seen: string[] = [];
    const orig = client.query.bind(client);
    client.query = (async (...args: Parameters<PGlite['query']>) => {
      seen.push(String(args[0]));
      return orig(...args);
    }) as PGlite['query'];
    try {
      await computeDatasetStateHash(db, 'jra-graded', 2029, parsed.data, '2027-01-01T00:00:00.000Z');
    } finally {
      client.query = orig;
    }
    expect(seen.some((q) => /concat\(v\.slug/i.test(q))).toBe(false);
    expect(seen.filter((q) => /md5\(COALESCE/i.test(q)).length).toBe(5);
  });

  it('ignores venue_events changes when only timezone changes, but hashes them when retiring a venue', async () => {
    const [tokyo] = await db.select().from(venues).where(eq(venues.slug, 'tokyo'));
    const tzChange = parseCsvUploadBytes(encodeCsv(VENUE_HEADER, venueRow('tokyo', { timezone: 'Asia/Seoul' }), venueRow('kyoto')), 'venues');
    const retireTokyo = parseCsvUploadBytes(encodeCsv(VENUE_HEADER, venueRow('kyoto')), 'venues');
    if (!tzChange.ok || !retireTokyo.ok) throw new Error('parse failed');
    const nowIso = '2027-01-01T00:00:00.000Z';

    const tzBefore = await computeDatasetStateHash(db, 'venues', undefined, tzChange.data, nowIso);
    const retBefore = await computeDatasetStateHash(db, 'venues', undefined, retireTokyo.data, nowIso);

    await db.insert(venueEvents).values({
      venueId: tokyo!.id, year: 1990, kind: 'record',
      titleEn: 'Record', titleJa: '記録', titleVi: 'Kỷ lục',
      summaryEn: 'S', summaryJa: 'S', summaryVi: 'S',
      bodyEn: 'B', bodyJa: 'B', bodyVi: 'B',
      sourceUrl: 'https://japanracing.jp/tokyo',
    });

    expect(await computeDatasetStateHash(db, 'venues', undefined, tzChange.data, nowIso)).toBe(tzBefore);
    expect(await computeDatasetStateHash(db, 'venues', undefined, retireTokyo.data, nowIso)).not.toBe(retBefore);
  });
});

describe('NEW-7 prelock scoping and read-only dry-run lockImporter', () => {
  it('skips prelocking race_days for another admin or consumed preview token', async () => {
    const other = await addImportAdmin(db, 'u-other');
    const preview = await previewForCommit(db, admin, {
      datasetType: 'venues', bytes: encodeCsv(VENUE_HEADER, venueRow('tokyo', { timezone: 'Asia/Seoul' }), venueRow('kyoto')),
    });
    const queries: string[] = [];
    const orig = client.query.bind(client);
    client.query = (async (...args: Parameters<PGlite['query']>) => {
      queries.push(String(args[0]));
      return orig(...args);
    }) as PGlite['query'];
    try {
      await db.transaction((tx) => prelockRaceDaysForImport(tx as unknown as Db, preview.previewToken, other.id));
      expect(queries.some((q) => /FOR UPDATE/i.test(q))).toBe(false);
      await db.update(importPreviews).set({ consumedAt: new Date() }).where(eq(importPreviews.token, preview.previewToken));
      await db.transaction((tx) => prelockRaceDaysForImport(tx as unknown as Db, preview.previewToken, admin.id));
      expect(queries.some((q) => /FOR UPDATE/i.test(q))).toBe(false);
    } finally {
      client.query = orig;
    }
  });

  it('does not acquire pg_advisory_xact_lock during read-only retireMissing dry-run', async () => {
    const parsed = parseCsvUploadBytes(encodeCsv(RACE_HEADER, raceRow('derby', 'tokyo', '2029-05-27')), 'jra-graded', 2029);
    if (!parsed.ok) throw new Error('parse failed');
    const queries: string[] = [];
    const orig = client.query.bind(client);
    client.query = (async (...args: Parameters<PGlite['query']>) => {
      queries.push(String(args[0]));
      return orig(...args);
    }) as PGlite['query'];
    try {
      const rep = await runImport(db, parsed.data, { write: false, allowMissing: false, retireMissing: true });
      expect(rep.ok).toBe(true);
    } finally {
      client.query = orig;
    }
    expect(queries.some((q) => /pg_advisory_xact_lock/i.test(q))).toBe(false);
  });
});

describe('NEW-7 live invoice auth and prelock reuse', () => {

  it('re-checks live admin role and isDemo inside getInvoiceForViewer (NEW-7)', async () => {
    await db.insert(users).values([
      { id: 'real-buyer', name: 'Buyer', email: 'buyer@example.com', emailVerified: true, role: 'customer', isDemo: false },
      { id: 'demoted-admin', name: 'Demoted', email: 'demoted@example.com', emailVerified: true, role: 'customer', isDemo: false },
      { id: 'demo-admin-stale', name: 'Demo', email: 'demo-a@demo.invalid', emailVerified: true, role: 'admin', isDemo: true, demoKind: 'admin', demoExpiresAt: new Date(Date.now() + 86_400_000) },
    ]);
    const [day] = await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2029-05-27'));
    const [stand] = await queryRows<{ id: number }>(db, sql`SELECT id FROM stands LIMIT 1`);
    const [seat] = await queryRows<{ id: number }>(db, sql`SELECT id FROM seats LIMIT 1`);
    const [ord] = await db.insert(orders).values({
      code: 'RR23456789', userId: 'real-buyer', raceDayId: day!.id, status: 'pending',
      currency: 'JPY', totalMinor: 10000, locale: 'en', expiresAt: new Date(Date.now() + 600_000), isDemo: false,
    }).returning();
    await db.execute(sql`INSERT INTO order_items (order_id, race_day_id, seat_id, stand_id, price_minor, currency) VALUES (${ord!.id}, ${day!.id}, ${seat!.id}, ${stand!.id}, 10000, 'JPY')`);
    await db.execute(sql`INSERT INTO seat_claims (race_day_id, seat_id, user_id, order_id, state, expires_at) VALUES (${day!.id}, ${seat!.id}, 'real-buyer', ${ord!.id}, 'held', clock_timestamp() + interval '10 minutes')`);
    await db.execute(sql`INSERT INTO payments (order_id, gateway, gateway_ref, amount_minor, currency, status) VALUES (${ord!.id}, 'simulator', 'inv-ref', 10000, 'JPY', 'open')`);
    createSimulatorGateway({ secret: 's'.repeat(32), siteUrl: 'http://localhost:3100' });
    await settlePayment(db, { gateway: 'simulator', eventId: 'inv-ev', gatewayRef: 'inv-ref', type: 'succeeded', amountMinor: 10000, currency: 'JPY', chargeRef: 'ch-inv', paidAt: new Date() });
    const [inv] = await queryRows<{ number: string }>(db, sql`SELECT number FROM invoices WHERE order_id = ${ord!.id} LIMIT 1`);

    expect(await getInvoiceForViewer(db, { number: inv!.number, viewer: { id: 'demoted-admin', role: 'admin', isDemo: false } })).toBeNull();
    expect(await getInvoiceForViewer(db, { number: inv!.number, viewer: { id: 'demo-admin-stale', role: 'admin', isDemo: false } })).toBeNull();
    expect(await getInvoiceForViewer(db, { number: inv!.number, viewer: { id: 'real-buyer', role: 'customer', isDemo: false } })).not.toBeNull();
  });

  it('keeps commitCsvImport passing when reusing parsed venues.csv from prelock', async () => {
    const preview = await previewForCommit(db, admin, {
      datasetType: 'venues', bytes: encodeCsv(VENUE_HEADER, venueRow('tokyo', { timezone: 'Asia/Seoul' }), venueRow('kyoto')),
    });
    expect((await commitCsvImport(db, admin, preview)).ok).toBe(true);
  });

  it('ignores non-schedule venue metadata edits in season state hash but reacts to schedule-affecting columns', async () => {
    const parsed = parseCsvUploadBytes(
      encodeCsv(RACE_HEADER, raceRow('derby', 'tokyo', '2029-05-27', { start: '15:50' }), raceRow('k-race', 'kyoto', '2029-06-03')),
      'jra-graded',
      2029,
    );
    if (!parsed.ok) throw new Error('parse failed');
    const nowIso = '2027-01-01T00:00:00.000Z';
    const hash = () => computeDatasetStateHash(db, 'jra-graded', 2029, parsed.data, nowIso);
    const baseline = await hash();

    await db.update(venues).set({
      nameEn: 'Tokyo Renamed',
      region: 'Kanto',
      sourceUrl: 'https://example.com/tokyo-updated',
      version: sql`version + 1`,
    }).where(eq(venues.slug, 'tokyo'));
    expect(await hash()).toBe(baseline);

    await db.update(venues).set({ timezone: 'America/New_York' }).where(eq(venues.slug, 'tokyo'));
    const afterTz = await hash();
    expect(afterTz).not.toBe(baseline);

    await db.update(venues).set({ status: 'seasonal' }).where(eq(venues.slug, 'tokyo'));
    const afterStatus = await hash();
    expect(afterStatus).not.toBe(afterTz);

    await db.update(venues).set({ country: 'US' }).where(eq(venues.slug, 'kyoto'));
    const afterCountry = await hash();
    expect(afterCountry).not.toBe(afterStatus);

    await db.update(venues).set({ disciplines: ['harness'] }).where(eq(venues.slug, 'tokyo'));
    expect(await hash()).not.toBe(afterCountry);
  });
});
