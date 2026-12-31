import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { invoiceCounters, invoices, orders, payments, raceDays, seatClaims, settings, tickets } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { loadImportDir } from '@/importer/load';
import { runImport } from '@/importer/orchestrate';
import { holdGeneral, holdSeats } from '@/modules/booking';
import { checkIn } from '@/modules/gate';
import { settlePayment } from '@/modules/payments';
import { cancelTicket } from '@/modules/tickets';
import { readDemoLastResetAt, runDemoReset } from './index';
import { enableDemoModeForTest } from './demo-test-fixtures';
import {
  isDeadlockError,
  seedConcurrencyWorld,
  seedPaidTicket,
  seedSettledDemoOrder,
  truncateResetWorld,
  withConn,
} from './reset-concurrency-fixtures';

const TICKET_SECRET = 'pg-reset-conc-ticket-secret-01234567';

let pgDb: PgTestDb;
let db: Db;
enableDemoModeForTest();

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

beforeEach(async () => {
  await truncateResetWorld(db);
});

afterAll(async () => {
  await pgDb.drop();
});

async function runNoDeadlock<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    expect(isDeadlockError(err), 'unexpected 40P01 deadlock').toBe(false);
    throw err;
  }
}

describe('runDemoReset vs booking and payments', () => {
  it('1. reset vs settlePayment preserves real invoices and keeps invoice numbers sequential (NR-1)', async () => {
    const fx = await seedConcurrencyWorld(db);
    // Start with a paid demo order (counter = 1) that reset deletes while real payments settle concurrently.
    await seedSettledDemoOrder(db, { userId: 'demo-exp', raceDayId: fx.day.id, seatId: fx.reservedSeats[0]!, ref: 'demo-del-1' });
    const real1 = await holdSeats(db, { userId: 'real-1', raceDayId: fx.day.id, seatIds: [fx.reservedSeats[1]!], locale: 'en' });
    const real2 = await holdSeats(db, { userId: 'real-2', raceDayId: fx.day.id, seatIds: [fx.reservedSeats[2]!], locale: 'en' });
    if (!real1.ok || !real2.ok) throw new Error('real holds failed');
    await db.insert(payments).values([
      { orderId: real1.value.orderId, gateway: 'simulator', gatewayRef: 'r1-pay', amountMinor: real1.value.totalMinor, currency: 'JPY', status: 'open' },
      { orderId: real2.value.orderId, gateway: 'simulator', gatewayRef: 'r2-pay', amountMinor: real2.value.totalMinor, currency: 'JPY', status: 'open' },
    ]);

    const [resetRes, s1, s2] = await runNoDeadlock(() =>
      Promise.all([
        withConn(pgDb, (cdb) => runDemoReset(cdb, { demoMode: true, dataDir: null })),
        withConn(pgDb, (cdb) => settlePayment(cdb, {
          gateway: 'simulator', eventId: 'evt-r1', gatewayRef: 'r1-pay', type: 'succeeded',
          amountMinor: real1.value.totalMinor, currency: 'JPY', chargeRef: 'ch-r1', paidAt: new Date('2027-05-01T12:00:00Z'),
        })),
        withConn(pgDb, (cdb) => settlePayment(cdb, {
          gateway: 'simulator', eventId: 'evt-r2', gatewayRef: 'r2-pay', type: 'succeeded',
          amountMinor: real2.value.totalMinor, currency: 'JPY', chargeRef: 'ch-r2', paidAt: new Date('2027-05-01T12:00:00Z'),
        })),
      ]),
    );

    expect(resetRes.ok).toBe(true);
    expect(s1).toBe('PAID');
    expect(s2).toBe('PAID');

    const invRows = await db.select().from(invoices);
    expect(invRows).toHaveLength(2);
    expect(new Set(invRows.map((i) => i.number)).size).toBe(2);
    const [counter] = await db.select().from(invoiceCounters).where(eq(invoiceCounters.year, invRows[0]!.year));
    const maxSeq = Math.max(...invRows.map((i) => i.seq));
    expect(counter?.last).toBeGreaterThanOrEqual(maxSeq);
  });
});

describe('runDemoReset vs holdSeats and holdGeneral', () => {

  it('2. reset vs holdSeats and holdGeneral keeps live holds intact without deadlocks (NR-3)', async () => {
    const fx = await seedConcurrencyWorld(db);
    await seedSettledDemoOrder(db, { userId: 'demo-exp', raceDayId: fx.day.id, seatId: fx.reservedSeats[0]!, ref: 'demo-del-2' });

    let demoHoldOrderId = 0;
    const [resetRes, realHold] = await runNoDeadlock(() =>
      Promise.all([
        withConn(pgDb, (cdb) =>
          runDemoReset(cdb, {
            demoMode: true,
            dataDir: null,
            hooks: {
              onStep: async (step) => {
                if (step === 'after_protect_active') {
                  const held = await withConn(pgDb, (hdb) =>
                    holdSeats(hdb, { userId: 'demo-live-1', raceDayId: fx.day.id, seatIds: [fx.reservedSeats[3]!], locale: 'en' }),
                  );
                  if (held.ok) demoHoldOrderId = held.value.orderId;
                }
              },
            },
          }),
        ),
        withConn(pgDb, (cdb) =>
          holdGeneral(cdb, { userId: 'real-1', raceDayId: fx.day.id, standId: fx.generalStand.id, count: 1, locale: 'en' }),
        ),
      ]),
    );

    expect(resetRes.ok).toBe(true);
    expect(realHold.ok).toBe(true);
    expect(demoHoldOrderId).toBeGreaterThan(0);
    expect(await db.select().from(orders).where(eq(orders.id, demoHoldOrderId))).toHaveLength(1);
    expect(await db.select().from(seatClaims).where(eq(seatClaims.orderId, demoHoldOrderId))).toHaveLength(1);
    if (realHold.ok) {
      expect(await db.select().from(orders).where(eq(orders.id, realHold.value.orderId))).toHaveLength(1);
    }
  });
});

describe('runDemoReset vs cancel and gate', () => {

  it('3. reset vs cancelTicket preserves real cancellations and avoids deadlocks (NR-4)', async () => {
    const fx = await seedConcurrencyWorld(db);
    const realPaid = await seedPaidTicket(db, { userId: 'real-1', raceDayId: fx.day.id, seatId: fx.reservedSeats[1]!, ref: 'real-cxl' });
    const demoPaid = await seedPaidTicket(db, { userId: 'demo-live-1', raceDayId: fx.day.id, seatId: fx.reservedSeats[2]!, ref: 'demo-cxl' });

    const [resetRes, realCancel] = await runNoDeadlock(() =>
      Promise.all([
        withConn(pgDb, (cdb) => runDemoReset(cdb, { demoMode: true, dataDir: null })),
        withConn(pgDb, (cdb) => cancelTicket(cdb, { userId: 'real-1', ticketCode: realPaid.ticket.code, expectedAmountMinor: realPaid.totalMinor })),
        withConn(pgDb, (cdb) => cancelTicket(cdb, { userId: 'demo-live-1', ticketCode: demoPaid.ticket.code, expectedAmountMinor: demoPaid.totalMinor })),
      ]),
    );

    expect(resetRes.ok).toBe(true);
    expect(realCancel.ok).toBe(true);
    expect((await db.select().from(tickets).where(eq(tickets.id, realPaid.ticket.id)))[0]?.status).toBe('cancelled');
    expect(await db.select().from(invoices).where(eq(invoices.orderId, realPaid.orderId))).toHaveLength(2);
  });

  it('4. reset vs checkIn keeps real race day gate open and real scan valid (NR-2, NR-4)', async () => {
    const fx = await seedConcurrencyWorld(db);
    const realPaid = await seedPaidTicket(db, { userId: 'real-1', raceDayId: fx.day.id, seatId: fx.reservedSeats[1]!, ref: 'real-gate-1' });
    const demoPaid = await seedPaidTicket(db, { userId: 'demo-live-1', raceDayId: fx.day.id, seatId: fx.reservedSeats[2]!, ref: 'demo-gate-1' });

    const [resetRes, realScan] = await runNoDeadlock(() =>
      Promise.all([
        withConn(pgDb, (cdb) => runDemoReset(cdb, { demoMode: true, dataDir: null })),
        withConn(pgDb, (cdb) => checkIn(cdb, { code: realPaid.ticket.code, raceDayId: fx.day.id, gate: 'Main', staffId: 'real-gate', ticketSecret: TICKET_SECRET })),
        withConn(pgDb, (cdb) => checkIn(cdb, { code: demoPaid.ticket.code, raceDayId: fx.day.id, gate: 'Main', staffId: 'demo-gate', ticketSecret: TICKET_SECRET })),
      ]),
    );

    expect(resetRes.ok).toBe(true);
    expect(realScan.ok && realScan.value.status === 'ADMITTED').toBe(true);
    expect((await db.select().from(raceDays).where(eq(raceDays.id, fx.day.id)))[0]?.gateOpen).toBe(true);
    expect((await db.select().from(raceDays).where(eq(raceDays.id, fx.cleanDay.id)))[0]).toMatchObject({ status: 'on_sale', gateOpen: false });
  });
});

describe('runDemoReset vs import and second reset', () => {

  it('5. reset vs runImport serializes via importer advisory lock without deadlocks (NR-4)', async () => {
    const fx = await seedConcurrencyWorld(db);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-reset-imp-'));
    try {
      fs.writeFileSync(
        path.join(dir, 'venues.csv'),
        'slug,name_en,name_ja,country,region,timezone,lat,lng,surface,direction,discipline,organiser,status,circumference_m,source_url\n' +
          'tokyo,Tokyo,東京競馬場,JP,Tokyo,Asia/Tokyo,35.66,139.48,turf,left,gallop,JRA,active,2083,https://japanracing.jp/tokyo\n',
      );
      const [resetRes, importRes] = await runNoDeadlock(() =>
        Promise.all([
          withConn(pgDb, (cdb) => runDemoReset(cdb, { demoMode: true, dataDir: null })),
          withConn(pgDb, (cdb) => runImport(cdb, loadImportDir(dir), { write: true, allowMissing: true })),
        ]),
      );
      expect(resetRes.ok).toBe(true);
      expect(importRes.ok).toBe(true);
      expect((await db.select().from(raceDays).where(eq(raceDays.id, fx.cleanDay.id)))[0]?.status).toBe('on_sale');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('runDemoReset vs second reset and lease theft', () => {

  it('6. concurrent second reset is rejected and lease theft stops with LEASE_LOST (NR-7)', async () => {
    await seedConcurrencyWorld(db);
    const [r1, r2] = await Promise.all([
      withConn(pgDb, (cdb) => runDemoReset(cdb, { demoMode: true, dataDir: null })),
      withConn(pgDb, (cdb) => runDemoReset(cdb, { demoMode: true, dataDir: null })),
    ]);
    const oks = [r1, r2].filter((r) => r.ok);
    const busy = [r1, r2].filter((r) => !r.ok && r.error === 'ALREADY_RUNNING');
    expect(oks).toHaveLength(1);
    expect(busy).toHaveLength(1);

    const earlier = new Date('2026-01-01T03:00:00.000Z');
    await db.execute(sql`
      INSERT INTO settings (key, value, version)
      VALUES ('demo_last_reset_at', to_jsonb(${earlier.toISOString()}::text), 1)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
    `);
    const stolen = await runDemoReset(db, {
      demoMode: true,
      dataDir: null,
      hooks: {
        onStep: async (step) => {
          if (step === 'after_reset_invoice_counter') {
            await withConn(pgDb, (other) =>
              other.execute(sql`
                UPDATE settings
                SET value = jsonb_build_object('runId', 'other-worker', 'lockedUntil', (clock_timestamp() + interval '10 minutes')::text)
                WHERE key = 'demo_reset_lock'
              `),
            );
          }
        },
      },
    });
    expect(stolen).toEqual({ ok: false, error: 'LEASE_LOST' });
    expect((await readDemoLastResetAt(db))?.toISOString()).toBe(earlier.toISOString());
    const [lockRow] = await db.select().from(settings).where(eq(settings.key, 'demo_reset_lock'));
    expect((lockRow?.value as { runId?: string })?.runId).toBe('other-worker');
  });
});
