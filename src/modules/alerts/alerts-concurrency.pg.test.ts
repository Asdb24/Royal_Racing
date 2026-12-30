import { eq, isNull, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import * as schema from '@/db/schema';
import { outbox, raceAlerts, users } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { updateRaceDaySchedule } from '@/modules/admin';
import { createOutboxHandlers, type MailMessage } from '@/modules/mail';
import { runOutbox } from '@/modules/outbox';
import { createSimulatorGateway } from '@/modules/payments';
import {
  dbNow,
  seedPackageWorld,
  TEST_PKG_AUTH_SECRET,
  truncatePackageWorld,
  type PackageTestWorld,
} from '@/modules/packages/package-test-fixtures';
import { enqueueRaceAlertFanout, subscribeRaceAlert } from './index';

let pgDb: PgTestDb;
let db: Db;
let fx: PackageTestWorld;

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

beforeEach(async () => {
  await truncatePackageWorld(db);
  fx = await seedPackageWorld(db);
});

afterAll(async () => {
  await pgDb.drop();
});

function isDeadlockError(err: unknown): boolean {
  let cur: unknown = err;
  while (cur && typeof cur === 'object') {
    if ((cur as { code?: string }).code === '40P01') return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

async function runOnTwoConnections<A, B>(fnA: (cdb: Db) => Promise<A>, fnB: (cdb: Db) => Promise<B>): Promise<[A, B]> {
  const c1 = await pgDb.pool.connect();
  const c2 = await pgDb.pool.connect();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  try {
    const db1 = drizzle(c1, { schema, casing: 'snake_case' }) as unknown as Db;
    const db2 = drizzle(c2, { schema, casing: 'snake_case' }) as unknown as Db;
    const p1 = gate.then(() => fnA(db1));
    const p2 = gate.then(() => fnB(db2));
    release();
    return await Promise.all([p1, p2]);
  } finally {
    c1.release();
    c2.release();
  }
}

async function testConcurrentFanoutDelivery() {
  const bulkUsers = Array.from({ length: 260 }, (_, i) => ({
    id: `pg-bulk-${String(i).padStart(3, '0')}`, name: `Bulk ${i}`, email: `pg-bulk-${i}@example.com`,
    emailVerified: i < 70 || i >= 190, role: 'customer' as const, locale: 'en' as const,
  }));
  await db.insert(users).values(bulkUsers);
  await db.insert(raceAlerts).values(
    bulkUsers.map((u) => ({ userId: u.id, raceDayId: fx.dayIds[0], raceSeriesId: null, notifyOnSale: true, notifyDateConfirmed: false, notifyTimeChanged: false })),
  );
  await enqueueRaceAlertFanout(db, { event: 'on_sale', raceDayId: fx.dayIds[0], version: 2 });

  const sent: MailMessage[] = [];
  const simulator = createSimulatorGateway({ secret: 's'.repeat(32), siteUrl: 'http://localhost:3000' });
  const makeHandlers = (cdb: Db) => createOutboxHandlers({
    db: cdb, mailer: { send: async (msg) => { sent.push(msg); } }, gateways: { simulator },
    siteUrl: 'http://localhost:3000', verifySecret: 'verify-secret-0123456789abcdef01234567', authSecret: TEST_PKG_AUTH_SECRET,
  });

  for (let round = 0; round < 6; round++) {
    const queued = await db.select({ id: outbox.id }).from(outbox).where(isNull(outbox.doneAt));
    if (queued.length === 0) break;
    await runOnTwoConnections((cdb) => runOutbox(cdb, makeHandlers(cdb), { limit: 100 }), (cdb) => runOutbox(cdb, makeHandlers(cdb), { limit: 100 }));
  }
  const recipients = sent.map((m) => m.to);
  expect(recipients).toHaveLength(140);
  expect(new Set(recipients).size).toBe(140);
}

async function testConcurrentSubscribeCeiling() {
  await db.execute(sql`UPDATE settings SET value = '1'::jsonb WHERE key = 'max_alerts_per_user'`);
  const [r1, r2] = await runOnTwoConnections(
    (cdb) => subscribeRaceAlert(cdb, { userId: fx.users[0]!, target: { kind: 'race_day', raceDayId: fx.dayIds[0] }, flags: { notifyOnSale: true, notifyDateConfirmed: false, notifyTimeChanged: false } }),
    (cdb) => subscribeRaceAlert(cdb, { userId: fx.users[0]!, target: { kind: 'race_day', raceDayId: fx.dayIds[1] }, flags: { notifyOnSale: true, notifyDateConfirmed: false, notifyTimeChanged: false } }),
  );
  expect([r1.ok, r2.ok].filter(Boolean)).toHaveLength(1);
  expect(r1.ok ? r2 : r1).toEqual({ ok: false, error: 'ALERT_LIMIT_EXCEEDED' });
  expect(await db.select().from(raceAlerts).where(eq(raceAlerts.userId, fx.users[0]!))).toHaveLength(1);
}

async function testSubscribeVsScheduleNoDeadlock() {
  const nextTime = new Date((await dbNow(db)).getTime() + 25 * 86_400_000);
  const [subRes, schedRes] = await runOnTwoConnections(
    (cdb) => subscribeRaceAlert(cdb, { userId: fx.users[0]!, target: { kind: 'race_day', raceDayId: fx.dayIds[0] }, flags: { notifyOnSale: false, notifyDateConfirmed: false, notifyTimeChanged: true } }),
    (cdb) => updateRaceDaySchedule(cdb, fx.admin, { raceDayId: fx.dayIds[0], expectedVersion: 1, firstRaceAt: nextTime, timeEstimated: false, dateStatus: 'confirmed', note: 'Schedule update race' }),
  ).catch((err: unknown) => {
    expect(isDeadlockError(err)).toBe(false);
    throw err;
  });
  expect(subRes.ok).toBe(true);
  expect(schedRes.ok).toBe(true);
}

describe('race alerts concurrency (two Postgres connections)', () => {
  it('delivers each reminder exactly once across two concurrent runOutbox workers over >250 rows', testConcurrentFanoutDelivery);
  it('never exceeds max_alerts_per_user on concurrent subscribeRaceAlert calls', testConcurrentSubscribeCeiling);
  it('runs subscribeRaceAlert(race_day) against updateRaceDaySchedule with zero deadlocks', testSubscribeVsScheduleNoDeadlock);
});
