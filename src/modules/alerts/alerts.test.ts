import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { orders, outbox, raceAlerts, raceDays, users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { updateRaceDaySchedule } from '@/modules/admin';
import { holdSeats } from '@/modules/booking';
import { runDemoReset } from '@/modules/demo';
import { enableDemoModeForTest } from '@/modules/demo/demo-test-fixtures';
import { dbNow, seedPackageWorld, TEST_PKG_AUTH_SECRET, type PackageTestWorld } from '@/modules/packages/package-test-fixtures';
import { deleteRaceAlert, dispatchRaceAlertBatch, enqueueRaceAlertFanout, listUserRaceAlerts, previewAlertByToken, signAlertUnsubToken, subscribeRaceAlert, unsubscribeByToken, updateRaceAlert } from './index';

enableDemoModeForTest();

let db: Db;
let fx: PackageTestWorld;

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedPackageWorld(db);
});

async function testVerifyBeforeTargetAndCeiling() {
  expect(await subscribeRaceAlert(db, { userId: fx.unverifiedUser, target: { kind: 'race_day', raceDayId: 999_999 }, flags: { notifyOnSale: true, notifyDateConfirmed: false, notifyTimeChanged: false } })).toEqual({ ok: false, error: 'EMAIL_NOT_VERIFIED' });
  await db.execute(sql`UPDATE settings SET value = '2'::jsonb WHERE key = 'max_alerts_per_user'`);
  const a1 = await subscribeRaceAlert(db, { userId: fx.users[0]!, target: { kind: 'race_day', raceDayId: fx.dayIds[0] }, flags: { notifyOnSale: true, notifyDateConfirmed: false, notifyTimeChanged: false } });
  const a2 = await subscribeRaceAlert(db, { userId: fx.users[0]!, target: { kind: 'race_day', raceDayId: fx.dayIds[1] }, flags: { notifyOnSale: true, notifyDateConfirmed: false, notifyTimeChanged: false } });
  expect(a1.ok && a2.ok).toBe(true);
  expect((await subscribeRaceAlert(db, { userId: fx.users[0]!, target: { kind: 'race_day', raceDayId: fx.dayIds[0] }, flags: { notifyOnSale: false, notifyDateConfirmed: true, notifyTimeChanged: false } })).ok).toBe(true);
  expect(await subscribeRaceAlert(db, { userId: fx.users[0]!, target: { kind: 'race_series', raceSeriesId: fx.seriesId }, flags: { notifyOnSale: true, notifyDateConfirmed: false, notifyTimeChanged: false } })).toEqual({ ok: false, error: 'ALERT_LIMIT_EXCEEDED' });
  if (!a1.ok) return;
  const upd = await updateRaceAlert(db, { userId: fx.users[0]!, alertId: a1.value.id, flags: { notifyOnSale: false, notifyDateConfirmed: false, notifyTimeChanged: true } });
  expect(upd.ok && upd.value.notifyTimeChanged).toBe(true);
  expect(await listUserRaceAlerts(db, fx.users[0]!)).toHaveLength(2);
  expect(await deleteRaceAlert(db, { userId: fx.users[1]!, alertId: a1.value.id })).toEqual({ ok: false, error: 'NOT_FOUND' });
  expect(await deleteRaceAlert(db, { userId: fx.users[0]!, alertId: a1.value.id })).toEqual({ ok: true, value: undefined });
}

async function testPreviewAndUnsubscribeToken() {
  const sub = await subscribeRaceAlert(db, { userId: fx.users[0]!, target: { kind: 'race_day', raceDayId: fx.dayIds[0] }, flags: { notifyOnSale: true, notifyDateConfirmed: false, notifyTimeChanged: false } });
  if (!sub.ok) throw new Error('sub failed');
  const token = signAlertUnsubToken({ alertId: sub.value.id, userId: fx.users[0]! }, TEST_PKG_AUTH_SECRET);
  expect((await previewAlertByToken(db, token, TEST_PKG_AUTH_SECRET)).ok).toBe(true);
  expect(await listUserRaceAlerts(db, fx.users[0]!)).toHaveLength(1);
  const forged = signAlertUnsubToken({ alertId: sub.value.id, userId: fx.users[1]! }, TEST_PKG_AUTH_SECRET);
  await unsubscribeByToken(db, forged, TEST_PKG_AUTH_SECRET);
  expect(await listUserRaceAlerts(db, fx.users[0]!)).toHaveLength(1);
  expect(await unsubscribeByToken(db, 'RRA1.bad', TEST_PKG_AUTH_SECRET)).toEqual({ ok: false, error: 'INVALID_TOKEN' });
  expect(await unsubscribeByToken(db, token, TEST_PKG_AUTH_SECRET)).toEqual({ ok: true, value: { alertId: sub.value.id } });
  const after = await previewAlertByToken(db, token, TEST_PKG_AUTH_SECRET);
  expect(after.ok && after.value.status === 'already_removed').toBe(true);
}

async function testFanoutPaginationAndDedupe() {
  const bulkUsers = Array.from({ length: 260 }, (_, i) => ({
    id: `bulk-u-${String(i).padStart(3, '0')}`, name: `Bulk ${i}`, email: `bulk-${i}@example.com`,
    emailVerified: i < 70 || i >= 190, role: 'customer' as const, locale: 'en' as const,
  }));
  await db.insert(users).values(bulkUsers);
  await db.insert(raceAlerts).values(bulkUsers.map((u) => ({ userId: u.id, raceDayId: fx.dayIds[0], raceSeriesId: null, notifyOnSale: true, notifyDateConfirmed: false, notifyTimeChanged: false })));
  await db.insert(raceAlerts).values({ userId: 'bulk-u-000', raceDayId: null, raceSeriesId: fx.seriesId, notifyOnSale: true, notifyDateConfirmed: false, notifyTimeChanged: false });
  await enqueueRaceAlertFanout(db, { event: 'on_sale', raceDayId: fx.dayIds[0], version: 2 });
  const first = await dispatchRaceAlertBatch(db, { event: 'on_sale', raceDayId: fx.dayIds[0], version: 2, cursor: 0 });
  expect(first.continued).toBe(true);
  const contJobs = await db.select().from(outbox).where(eq(outbox.kind, 'dispatch_race_alerts'));
  const secondPayload = contJobs.find((j) => Number((j.payload as { cursor?: number }).cursor ?? 0) > 0)?.payload as { cursor: number };
  expect((await dispatchRaceAlertBatch(db, { event: 'on_sale', raceDayId: fx.dayIds[0], version: 2, cursor: secondPayload.cursor })).continued).toBe(true);
  const thirdCursor = (await db.select().from(outbox).where(eq(outbox.kind, 'dispatch_race_alerts'))).map((j) => Number((j.payload as { cursor?: number }).cursor ?? 0)).sort((a, b) => b - a)[0]!;
  expect((await dispatchRaceAlertBatch(db, { event: 'on_sale', raceDayId: fx.dayIds[0], version: 2, cursor: thirdCursor })).continued).toBe(false);
  expect(await db.select().from(outbox).where(eq(outbox.kind, 'race_alert_mail'))).toHaveLength(140);
}

async function testSkipFinishedAndScheduleTruncate() {
  await db.update(raceDays).set({ status: 'cancelled' }).where(eq(raceDays.id, fx.dayIds[2]));
  expect(await dispatchRaceAlertBatch(db, { event: 'on_sale', raceDayId: fx.dayIds[2], version: 1, cursor: 0 })).toEqual({ scanned: 0, enqueued: 0, continued: false });
  const hold = await holdSeats(db, { userId: fx.users[0]!, raceDayId: fx.dayIds[0], seatIds: [fx.finishSeats[0]!], locale: 'en' });
  if (!hold.ok) throw new Error('hold failed');
  const earlier = new Date((await dbNow(db)).getTime() + 2 * 60_000);
  await db.update(raceDays).set({ dateStatus: 'tentative' }).where(eq(raceDays.id, fx.dayIds[0]));
  const upd = await updateRaceDaySchedule(db, fx.admin, { raceDayId: fx.dayIds[0], expectedVersion: 1, firstRaceAt: earlier, timeEstimated: false, dateStatus: 'confirmed', note: 'Official schedule posted' });
  expect(upd.ok && upd.value.truncatedPendingOrders === 1).toBe(true);
  if (upd.ok) expect(upd.value.alertsEnqueued).toEqual(['date_confirmed', 'time_changed']);
  expect((await db.select().from(orders).where(eq(orders.id, hold.value.orderId)))[0]!.expiresAt.getTime()).toBeLessThanOrEqual(earlier.getTime());
}

async function testDemoResetAlerts() {
  await subscribeRaceAlert(db, { userId: fx.users[0]!, target: { kind: 'race_day', raceDayId: fx.dayIds[0] }, flags: { notifyOnSale: true, notifyDateConfirmed: false, notifyTimeChanged: false } });
  await subscribeRaceAlert(db, { userId: fx.demoUser, target: { kind: 'race_day', raceDayId: fx.dayIds[0] }, flags: { notifyOnSale: true, notifyDateConfirmed: false, notifyTimeChanged: false } });
  const reset = await runDemoReset(db, { demoMode: true, dataDir: 'data' });
  expect(reset.ok && reset.value.deletedDemoRaceAlerts === 1).toBe(true);
  expect((await db.select().from(raceAlerts)).map((r) => r.userId)).toEqual([fx.users[0]!]);
}

async function testDemoAdminCannotReschedule() {
  const [before] = await db.select().from(raceDays).where(eq(raceDays.id, fx.dayIds[0]));
  const now = await dbNow(db);
  const res = await updateRaceDaySchedule(db, fx.demoAdmin, {
    raceDayId: fx.dayIds[0], expectedVersion: 1, firstRaceAt: new Date(now.getTime() + 30 * 86_400_000),
    timeEstimated: false, dateStatus: 'confirmed', note: 'Demo visitor moves the day',
  });
  expect(res).toEqual({ ok: false, error: 'DEMO_READ_ONLY' });
  expect((await db.select().from(raceDays).where(eq(raceDays.id, fx.dayIds[0])))[0]).toEqual(before);
}

async function testClosedSkipsOnSaleOnly() {
  await subscribeRaceAlert(db, {
    userId: fx.users[0]!,
    target: { kind: 'race_day', raceDayId: fx.dayIds[0] },
    flags: { notifyOnSale: true, notifyDateConfirmed: true, notifyTimeChanged: true },
  });
  await db.update(raceDays).set({ status: 'closed' }).where(eq(raceDays.id, fx.dayIds[0]));
  expect(await dispatchRaceAlertBatch(db, { event: 'on_sale', raceDayId: fx.dayIds[0], version: 2, cursor: 0 })).toEqual({ scanned: 0, enqueued: 0, continued: false });
  expect(await dispatchRaceAlertBatch(db, { event: 'date_confirmed', raceDayId: fx.dayIds[0], version: 2, cursor: 0 })).toEqual({ scanned: 1, enqueued: 1, continued: false });
  expect(await dispatchRaceAlertBatch(db, { event: 'time_changed', raceDayId: fx.dayIds[0], version: 2, cursor: 0 })).toEqual({ scanned: 1, enqueued: 1, continued: false });
}

async function testDraftSkipsOnSaleOnly() {
  await subscribeRaceAlert(db, {
    userId: fx.users[0]!,
    target: { kind: 'race_day', raceDayId: fx.dayIds[0] },
    flags: { notifyOnSale: true, notifyDateConfirmed: true, notifyTimeChanged: true },
  });
  await db.update(raceDays).set({ status: 'draft' }).where(eq(raceDays.id, fx.dayIds[0]));
  expect(await dispatchRaceAlertBatch(db, { event: 'on_sale', raceDayId: fx.dayIds[0], version: 2, cursor: 0 })).toEqual({ scanned: 0, enqueued: 0, continued: false });
  expect(await dispatchRaceAlertBatch(db, { event: 'date_confirmed', raceDayId: fx.dayIds[0], version: 2, cursor: 0 })).toEqual({ scanned: 1, enqueued: 1, continued: false });
  expect(await dispatchRaceAlertBatch(db, { event: 'time_changed', raceDayId: fx.dayIds[0], version: 2, cursor: 0 })).toEqual({ scanned: 1, enqueued: 1, continued: false });
}

describe('race alerts CRUD, limits, and unsubscribe', () => {
  it('checks email verification before TARGET_NOT_FOUND and enforces max_alerts_per_user with upsert at ceiling', testVerifyBeforeTargetAndCeiling);
  it('previews without deleting on GET and unsubscribes via valid token only', testPreviewAndUnsubscribeToken);
  it('handles repeated unsubscribeByToken idempotently without touching other alerts', async () => {
    await subscribeRaceAlert(db, {
      userId: fx.users[0]!,
      target: { kind: 'race_day', raceDayId: fx.dayIds[0] },
      flags: { notifyOnSale: true, notifyDateConfirmed: false, notifyTimeChanged: false },
    });
    await subscribeRaceAlert(db, {
      userId: fx.users[1]!,
      target: { kind: 'race_day', raceDayId: fx.dayIds[0] },
      flags: { notifyOnSale: true, notifyDateConfirmed: false, notifyTimeChanged: false },
    });
    const rows = await db.select().from(raceAlerts);
    const first = rows.find((r) => r.userId === fx.users[0])!;
    const second = rows.find((r) => r.userId === fx.users[1])!;
    const token = signAlertUnsubToken({ alertId: first.id, userId: first.userId }, TEST_PKG_AUTH_SECRET);
    expect((await unsubscribeByToken(db, token, TEST_PKG_AUTH_SECRET)).ok).toBe(true);
    expect((await unsubscribeByToken(db, token, TEST_PKG_AUTH_SECRET)).ok).toBe(true);
    expect((await db.select().from(raceAlerts)).map((r) => r.id)).toEqual([second.id]);
  });
});

describe('fanout pagination, dedupe, schedule update, and demo reset', () => {
  it('pages past 120 consecutive unverified rows and deduplicates series+day alerts', testFanoutPaginationAndDedupe);
  it('skips finished/cancelled days and updates schedule with hold truncation + alert enqueue', testSkipFinishedAndScheduleTruncate);
  it('skips on_sale fanout for closed days while allowing date_confirmed and time_changed', testClosedSkipsOnSaleOnly);
  it('skips on_sale fanout for draft days while allowing date_confirmed and time_changed', testDraftSkipsOnSaleOnly);
  it('deletes demo alerts during nightly reset while keeping real alerts', testDemoResetAlerts);
  it('keeps the demo admin from moving a race day, which the nightly reset would not undo', testDemoAdminCannotReschedule);
});
