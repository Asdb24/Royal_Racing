import type { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { orderItems, orders, raceDays, raceDayStands, races, seats, settings, stands, tickets, venues } from '@/db/schema';
import { createTestDbWithClient } from '@/db/testing';
import { runImport } from '@/importer/orchestrate';
import { syncRaceDayDateStatuses } from '@/importer/race-day-status-sync';
import { reconcileDepartedRaceDays } from '@/importer/race-day-reconcile';
import { aggregateRaceDays, upsertRaceDays } from '@/importer/season-days';
import { loadImportDir } from '@/importer/load';
import { updateAdminHorse, updateAdminJockey, updateAdminVenue, updateAdminVenueEvent } from '@/modules/admin/content';
import { updateStandPrices } from '@/modules/admin/race-days';
import { cancelRaceDay, reconcileCancelledRaceDay } from '@/modules/payments';
import type { Viewer } from '@/modules/identity';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  addImportAdmin, encodeCsv, importCsv, previewForCommit, RACE_HEADER, raceRow, VENUE_HEADER, venueRow,
} from './import-test-fixtures';
import { commitCsvImport, computeDatasetStateHash, previewCsvImport } from './index';
import { parseCsvUploadBytes } from './parse-upload';

let db: Db;
let client: PGlite;
let admin: Viewer;

function traceQueries(pglite: PGlite) {
  const queries: string[] = [];
  const origQuery = pglite.query.bind(pglite);
  const origExec = pglite.exec.bind(pglite);
  const origTx = pglite.transaction.bind(pglite);
  pglite.query = (async (...args: Parameters<PGlite['query']>) => {
    queries.push(String(args[0]));
    return origQuery(...args);
  }) as PGlite['query'];
  pglite.exec = (async (...args: Parameters<PGlite['exec']>) => {
    queries.push(String(args[0]));
    return origExec(...args);
  }) as PGlite['exec'];
  pglite.transaction = (async (cb: Parameters<PGlite['transaction']>[0]) =>
    origTx((tx) => {
      const tq = tx.query.bind(tx);
      const te = tx.exec.bind(tx);
      tx.query = ((...a: Parameters<typeof tq>) => { queries.push(String(a[0])); return tq(...a); }) as typeof tq;
      tx.exec = ((...a: Parameters<typeof te>) => { queries.push(String(a[0])); return te(...a); }) as typeof te;
      return cb(tx);
    })) as PGlite['transaction'];
  return {
    queries,
    restore: () => {
      pglite.query = origQuery;
      pglite.exec = origExec;
      pglite.transaction = origTx;
    },
  };
}

function fk23503Error() {
  return Object.assign(new Error('insert or update violates foreign key'), {
    code: '23503',
    constraint: 'race_day_stands_venue_currency_fk',
  });
}

function venueInput(overrides: Partial<Parameters<typeof updateAdminVenue>[2]['input']> = {}) {
  return {
    slug: 'tokyo', name_en: 'tokyo Racecourse', name_ja: '', country: 'JP',
    region: 'Tokyo', timezone: 'Asia/Tokyo', lat: '35.66', lng: '139.48',
    surface: 'turf', direction: 'left', discipline: 'gallop', organiser: 'JRA',
    status: 'active', circumference_m: '2083', source_url: 'https://example.com/tokyo',
    ...overrides,
  };
}

beforeEach(async () => {
  const setup = await createTestDbWithClient();
  db = setup.db;
  client = setup.client;
  admin = await addImportAdmin(db, 'u-sfix');
  await importCsv(db, admin, { datasetType: 'venues', bytes: encodeCsv(VENUE_HEADER, venueRow('tokyo'), venueRow('kyoto')) });
  await importCsv(db, admin, {
    datasetType: 'jra-graded', season: 2029,
    bytes: encodeCsv(RACE_HEADER, raceRow('derby', 'tokyo', '2029-05-27'), raceRow('oaks', 'tokyo', '2029-05-20')),
  });
});

describe('NEW-1: write-path prelock and ascending race_days id order', () => {
  it('locks affected race_days before writing venues on CLI runImport', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-new1-'));
    try {
      fs.writeFileSync(path.join(dir, 'venues.csv'), `${VENUE_HEADER}\n${venueRow('tokyo', { timezone: 'Asia/Seoul' })}\n${venueRow('kyoto')}\n`);
      const spy = traceQueries(client);
      const rep = await runImport(db, loadImportDir(dir), { write: true, allowMissing: false, now: new Date('2026-12-01T00:00:00Z') });
      spy.restore();

      expect(rep.ok).toBe(true);
      const lockIdx = spy.queries.findIndex((q) => /SELECT rd\.id FROM race_days rd/i.test(q) && /ORDER BY rd\.id ASC FOR UPDATE/i.test(q));
      const writeVenueIdx = spy.queries.findIndex((q) => /insert into "venues"/i.test(q));
      expect(lockIdx).toBeGreaterThanOrEqual(0);
      expect(writeVenueIdx).toBeGreaterThan(lockIdx);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('locks and updates race_days in ascending id order in syncRaceDayDateStatuses and upsertRaceDays', async () => {
    await db.update(raceDays).set({ dateStatus: 'tentative' });
    const spy = traceQueries(client);
    await syncRaceDayDateStatuses(db, [2029]);
    const syncLock = spy.queries.find((q) => /ORDER BY d\.id ASC\s+FOR UPDATE OF d/i.test(q));
    expect(syncLock).toBeDefined();

    const [tokyo] = await db.select().from(venues).where(eq(venues.slug, 'tokyo'));
    const allDays = await db.select().from(raceDays).orderBy(raceDays.id);
    const known = new Map(allDays.map((d) => [`tokyo|${d.onDate}`, d.id]));
    const parsed = parseCsvUploadBytes(encodeCsv(RACE_HEADER, raceRow('derby', 'tokyo', '2029-05-27'), raceRow('oaks', 'tokyo', '2029-05-20')), 'jra-graded', 2029);
    if (!parsed.ok) throw new Error('parse failed');
    const agg = aggregateRaceDays(parsed.data.seasonFiles, [], new Map([['tokyo', tokyo!]]), new Set(known.keys()));
    spy.queries.length = 0;
    await upsertRaceDays(db, agg, known);
    spy.restore();

    expect(spy.queries.some((q) => /from "race_days".*order by "race_days"\."id" asc for update/is.test(q))).toBe(true);
  });
});

describe('NEW-2: country change lock, venue FOR SHARE, and FK 23503 handling', () => {
  it('locks race_days on country-only updateAdminVenue and locks venue FOR SHARE in updateStandPrices', async () => {
    const [tokyo] = await db.select().from(venues).where(eq(venues.slug, 'tokyo'));
    const [day] = await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2029-05-27'));
    const [stand] = await db.select().from(stands).where(eq(stands.venueId, tokyo!.id));
    // Remove seeded stand prices and races so country change can proceed while still locking race_days.
    await db.delete(raceDayStands).where(eq(raceDayStands.venueId, tokyo!.id));
    await db.delete(races);

    const spy = traceQueries(client);
    const upd = await updateAdminVenue(db, admin, {
      id: tokyo!.id, expectedVersion: tokyo!.version, input: venueInput({ country: 'US' }),
    });
    const prelockSql = spy.queries.find((q) => /SELECT rd\.id FROM race_days rd/i.test(q));
    expect(upd.ok).toBe(true);
    expect(prelockSql).toContain('v.country::text <>');

    // A price typed in yen before the move must not be saved as the same number of dollars.
    const prices = [{ standId: stand!.id, priceMinor: 5000 }];
    expect(await updateStandPrices(db, admin, { raceDayId: day!.id, expectedVersion: day!.version, prices }))
      .toMatchObject({ ok: false, error: { code: 'STALE' } });

    spy.queries.length = 0;
    const priceRes = await updateStandPrices(db, admin, { raceDayId: day!.id, expectedVersion: day!.version + 1, prices });
    spy.restore();

    expect(priceRes.ok).toBe(true);
    const rdLockIdx = spy.queries.findIndex((q) => /FROM race_days\s+WHERE id = .* FOR UPDATE/is.test(q));
    const userLockIdx = spy.queries.findIndex((q) => /FROM users/i.test(q) && /FOR SHARE/i.test(q));
    const venueLockIdx = spy.queries.findIndex((q) => /SELECT currency FROM venues WHERE id = .* FOR SHARE/i.test(q));
    expect(rdLockIdx).toBeGreaterThanOrEqual(0);
    expect(userLockIdx).toBeGreaterThan(rdLockIdx);
    expect(venueLockIdx).toBeGreaterThan(userLockIdx);
  });

  it('maps race_day_stands_venue_currency_fk 23503 to existing business errors across all 3 paths', async () => {
    const [tokyo] = await db.select().from(venues).where(eq(venues.slug, 'tokyo'));
    const [day] = await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2029-05-27'));
    const [stand] = await db.select().from(stands).where(eq(stands.venueId, tokyo!.id));
    const preview = await previewForCommit(db, admin, {
      datasetType: 'venues', bytes: encodeCsv(VENUE_HEADER, venueRow('tokyo', { timezone: 'Asia/Seoul' }), venueRow('kyoto')),
    });
    const failingTxDb = new Proxy(db, {
      get(target, key) {
        if (key !== 'transaction') return Reflect.get(target, key, target);
        return async () => { throw fk23503Error(); };
      },
    });

    expect(await updateStandPrices(failingTxDb, admin, {
      raceDayId: day!.id, expectedVersion: day!.version, prices: [{ standId: stand!.id, priceMinor: 5000 }],
    })).toEqual({ ok: false, error: { code: 'STALE' } });
    expect(await updateAdminVenue(failingTxDb, admin, {
      id: tokyo!.id, expectedVersion: tokyo!.version, input: venueInput({ country: 'US' }),
    })).toEqual({
      ok: false,
      error: { code: 'TRANSITION_BLOCKED', reasons: [{ code: 'VENUE_COUNTRY_HAS_PRICED_STANDS', venueSlug: 'tokyo', fromCountry: 'JP', toCountry: 'US', count: 8 }] },
    });
    expect(await commitCsvImport(failingTxDb, admin, preview)).toEqual({ ok: false, error: 'DATA_CHANGED_SINCE_PREVIEW' });
  });
});

describe('P3: F2 refund_policy hash, F7 read-only snapshot, NEW-3 isPgId, NEW-4 UTC/DateStyle, version+1', () => {
  it('invalidates season preview when settings.refund_policy changes (F2)', async () => {
    const preview = await previewForCommit(db, admin, {
      datasetType: 'jra-graded', season: 2029,
      bytes: encodeCsv(RACE_HEADER, raceRow('derby', 'tokyo', '2029-05-27', { start: '15:50' }), raceRow('oaks', 'tokyo', '2029-05-20')),
    });
    await db.insert(settings).values({ key: 'refund_policy', value: { fullBeforeHours: 72, partialBeforeHours: 24, partialBps: 5000 } })
      .onConflictDoUpdate({ target: settings.key, set: { value: { fullBeforeHours: 72, partialBeforeHours: 24, partialBps: 5000 } } });
    expect(await commitCsvImport(db, admin, preview)).toEqual({ ok: false, error: 'DATA_CHANGED_SINCE_PREVIEW' });
  });

  it('wraps hash and dry-run inside one REPEATABLE READ READ ONLY transaction (F7)', async () => {
    const spy = traceQueries(client);
    const res = await previewCsvImport(db, admin, {
      datasetType: 'jra-graded', season: 2029, originalFilename: 'r.csv',
      bytes: encodeCsv(RACE_HEADER, raceRow('derby', 'tokyo', '2029-05-27', { start: '15:50' }), raceRow('oaks', 'tokyo', '2029-05-20')),
    });
    spy.restore();
    expect(res.ok && res.value.canCommit).toBe(true);
    const rrIdx = spy.queries.findIndex((q) => /SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY/i.test(q));
    const digestIdx = spy.queries.findIndex((q) => /md5\(COALESCE/i.test(q));
    expect(rrIdx).toBeGreaterThanOrEqual(0);
    expect(digestIdx).toBeGreaterThan(rrIdx);
  });

  it('returns NOT_FOUND for out-of-range ids in all 6 direct module functions (NEW-3)', async () => {
    for (const badId of [99_999_999_999, 0, -1]) {
      expect(await updateAdminVenue(db, admin, { id: badId, expectedVersion: 1, input: venueInput() })).toEqual({ ok: false, error: 'NOT_FOUND' });
      expect(await updateAdminHorse(db, admin, { id: badId, expectedVersion: 1, input: {
        slug: 'h', name: 'H', name_ja: '', country: 'JP', foaled_year: '2020', sex: 'horse', starts: '1', wins: '0',
        record_as_of: '', active: 'true', legend: 'false', silk_pattern: 'diamond', silk_color_a: '#000000', silk_color_b: '#ffffff', source_url: 'https://example.com/h',
      } })).toEqual({ ok: false, error: 'NOT_FOUND' });
      expect(await updateAdminJockey(db, admin, { id: badId, expectedVersion: 1, input: {
        slug: 'j', name: 'J', name_ja: '', country: 'JP', note_en: 'n', note_ja: 'n', note_vi: 'n', source_url: 'https://example.com/j',
      } })).toEqual({ ok: false, error: 'NOT_FOUND' });
      expect(await updateAdminVenueEvent(db, admin, { venueSlug: 'tokyo', eventId: badId, expectedVersion: 1, input: {
        year: '2020', on_date: '', kind: 'record', title_en: 't', title_ja: 't', title_vi: 't', summary_en: 's', summary_ja: 's', summary_vi: 's',
        body_en: 'b', body_ja: 'b', body_vi: 'b', featured: 'false', horse_slugs: '', source_url: 'https://example.com/e',
      } })).toEqual({ ok: false, error: 'NOT_FOUND' });
      expect(await cancelRaceDay(db, admin, { raceDayId: badId, note: 'x' })).toEqual({ ok: false, error: 'NOT_FOUND' });
      expect(await reconcileCancelledRaceDay(db, { raceDayId: badId, note: 'x' })).toEqual({ ok: false, error: 'NOT_FOUND' });
    }
  });
});

describe('P3: NEW-4 UTC/DateStyle digest and race_days.version increment on cancel', () => {
  it('produces identical state hashes across TimeZone and DateStyle settings (NEW-4)', async () => {
    const parsedSeason = parseCsvUploadBytes(encodeCsv(RACE_HEADER, raceRow('derby', 'tokyo', '2029-05-27')), 'jra-graded', 2029);
    const parsedVenues = parseCsvUploadBytes(encodeCsv(VENUE_HEADER, venueRow('tokyo'), venueRow('kyoto')), 'venues');
    if (!parsedSeason.ok || !parsedVenues.ok) throw new Error('parse failed');
    const nowIso = '2027-01-01T00:00:00.000Z';

    await client.exec(`SET TimeZone = 'UTC'; SET DateStyle = 'ISO, MDY';`);
    const s1 = await computeDatasetStateHash(db, 'jra-graded', 2029, parsedSeason.data, nowIso);
    const v1 = await computeDatasetStateHash(db, 'venues', undefined, parsedVenues.data, nowIso);

    await client.exec(`SET TimeZone = 'Asia/Tokyo'; SET DateStyle = 'SQL, DMY';`);
    const s2 = await computeDatasetStateHash(db, 'jra-graded', 2029, parsedSeason.data, nowIso);
    const v2 = await computeDatasetStateHash(db, 'venues', undefined, parsedVenues.data, nowIso);

    expect(s2).toBe(s1);
    expect(v2).toBe(v1);
  });

  it('increments race_days.version once when cancelling via cancelRaceDay or reconcileDepartedRaceDays', async () => {
    const [day1] = await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2029-05-27'));
    const [day2] = await db.select().from(raceDays).where(eq(raceDays.slug, 'tokyo-2029-05-20'));

    expect((await cancelRaceDay(db, admin, { raceDayId: day1!.id, note: 'rain' })).ok).toBe(true);
    const [after1] = await db.select().from(raceDays).where(eq(raceDays.id, day1!.id));
    expect(after1?.status).toBe('cancelled');
    expect(after1?.version).toBe(day1!.version + 1);
    await cancelRaceDay(db, admin, { raceDayId: day1!.id, note: 'repeat' });
    expect((await db.select().from(raceDays).where(eq(raceDays.id, day1!.id)))[0]?.version).toBe(day1!.version + 1);

    await db.delete(races).where(eq(races.raceDayId, day2!.id));
    const [stand] = await db.select().from(stands).where(eq(stands.venueId, day2!.venueId));
    const [seat] = await db.select().from(seats).where(eq(seats.standId, stand!.id));
    const [ord] = await db.insert(orders).values({
      code: 'RR23456789', userId: admin.id, raceDayId: day2!.id, status: 'paid', currency: 'JPY', totalMinor: 1000, locale: 'en', expiresAt: new Date('2029-05-20T00:00:00Z'),
    }).returning();
    const [oi] = await db.insert(orderItems).values({ orderId: ord!.id, raceDayId: day2!.id, seatId: seat!.id, standId: stand!.id, priceMinor: 1000, currency: 'JPY' }).returning();
    await db.insert(tickets).values({ code: 'T23456789ABC', orderId: ord!.id, orderItemId: oi!.id, raceDayId: day2!.id, seatId: seat!.id, holderId: admin.id, status: 'valid' });
    await db.update(raceDays).set({ status: 'on_sale' }).where(eq(raceDays.id, day2!.id));
    await reconcileDepartedRaceDays(db, new Set([day2!.id]), { nowIso: '2026-12-01T00:00:00Z' });
    const [after2] = await db.select().from(raceDays).where(eq(raceDays.id, day2!.id));
    expect(after2?.status).toBe('cancelled');
    expect(after2?.version).toBe(day2!.version + 1);
  });
});
