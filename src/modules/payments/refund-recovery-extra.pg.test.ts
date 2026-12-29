import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { outbox, raceDays, refunds } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { dbNow, seedBookingFixture, type BookingPgFixture } from '@/modules/booking/hold-test-fixtures';
import { enqueue, listDeadJobs, OUTBOX_MAX_ATTEMPTS, retryDeadJob } from '@/modules/outbox';
import { applyRefundWebhookEvent, dispatchRefundToGateway, refundOrder, retryFailedRefund } from './refunds';
import { settlePayment } from './settle';
import { holdAndCreatePayment, makeSucceededEvent, resetPhase4State, seedAdminActor } from './settle-test-fixtures';
import { createSimulatorGateway } from './simulator';

let pgDb: PgTestDb;
let db: Db;
let fx: BookingPgFixture;

const makeGateway = (overrides: Parameters<typeof createSimulatorGateway>[0]['onRefund'] = undefined, findFn?: Parameters<typeof createSimulatorGateway>[0]['onFindRefundByKey']) =>
  createSimulatorGateway({ secret: 'x'.repeat(40), siteUrl: 'http://127.0.0.1', onRefund: overrides, onFindRefundByKey: findFn });

beforeAll(async () => { pgDb = await createPgTestDb(); db = pgDb.db; });
afterAll(async () => { await pgDb.drop(); });
beforeEach(async () => {
  await resetPhase4State(db);
  fx = await seedBookingFixture(db, 10);
  const now = await dbNow(db);
  await db.update(raceDays).set({ firstRaceAt: new Date(now.getTime() + 240 * 3_600_000) }).where(eq(raceDays.id, fx.raceDayId));
});

async function buyAndQueueRefund() {
  const held = await holdAndCreatePayment(db, fx, { userIndex: 0, seatIds: [fx.finishSeats[0]!], gatewayRef: 're_extra_1' });
  await settlePayment(db, makeSucceededEvent({ eventId: 'evt_re_extra_1', gatewayRef: 're_extra_1', amountMinor: held.payment.amountMinor }));
  const admin = await seedAdminActor(db);
  await refundOrder(db, admin, { orderId: held.order.orderId, note: 'extra edge' });
  return { refundRow: (await db.select().from(refunds))[0]!, admin };
}

describe('refund retryDeadJob edge cases and stale webhook window', () => {
  it('rotates key_version and archives gateway_ref when retrying dead job with confirmed failure', async () => {
    const { refundRow, admin } = await buyAndQueueRefund();
    await db.update(refunds).set({ status: 'failed', failureConfirmed: true, dispatchCount: 2, gatewayRef: 're_conf_old' }).where(eq(refunds.id, refundRow.id));
    await db.update(outbox).set({ attempts: OUTBOX_MAX_ATTEMPTS, lastError: 'confirmed fail' }).where(eq(outbox.kind, 'send_refund'));

    const [dead] = await listDeadJobs(db);
    const failedLookupGw = createSimulatorGateway({
      secret: 'x'.repeat(40),
      siteUrl: 'http://127.0.0.1',
      onGetRefund: async (ref) => ({ ref, status: 'failed' }),
    });
    expect((await retryDeadJob(db, admin, dead!.id, { simulator: failedLookupGw })).ok).toBe(true);
    const [after] = await db.select().from(refunds).where(eq(refunds.id, refundRow.id));
    expect(after).toMatchObject({ status: 'queued', keyVersion: 2, dispatchCount: 0, gatewayRef: null, previousGatewayRefs: ['re_conf_old'] });

    // Stale webhook arriving while gateway_ref IS NULL must return DUPLICATE (200), not UNKNOWN (503)
    expect(await applyRefundWebhookEvent(db, {
      gateway: 'simulator', eventId: 'stale_while_null', gatewayRef: 're_conf_old', status: 'failed', reason: 'late',
    })).toBe('DUPLICATE');
  });

  it('rejects retryDeadJob for missing, live, done, and superseded attempt jobs', async () => {
    const { refundRow, admin } = await buyAndQueueRefund();
    const failedLookupGw = createSimulatorGateway({
      secret: 'x'.repeat(40),
      siteUrl: 'http://127.0.0.1',
      onGetRefund: async (ref) => ({ ref, status: 'failed' }),
    });
    expect(await retryDeadJob(db, admin, 999_999, { simulator: failedLookupGw })).toEqual({ ok: false, error: 'NOT_FOUND' });
    const [liveJob] = await db.select().from(outbox).where(eq(outbox.kind, 'send_refund'));
    expect(await retryDeadJob(db, admin, liveJob!.id, { simulator: failedLookupGw })).toEqual({ ok: false, error: 'NOT_DEAD' });

    await db.update(refunds).set({ status: 'failed', failureConfirmed: true, gatewayRef: 're_sup' }).where(eq(refunds.id, refundRow.id));
    await db.update(outbox).set({ attempts: OUTBOX_MAX_ATTEMPTS }).where(eq(outbox.id, liveJob!.id));
    expect((await retryFailedRefund(db, admin, refundRow.id, { simulator: failedLookupGw })).ok).toBe(true);
    // Old job is now done -> NOT_DEAD
    expect(await retryDeadJob(db, admin, liveJob!.id, { simulator: failedLookupGw })).toEqual({ ok: false, error: 'NOT_DEAD' });

    await enqueue(db, { kind: 'send_refund', payload: { refundId: refundRow.id, attempt: 1 }, dedupeKey: 'stale_dead_attempt' });
    await db.update(outbox).set({ attempts: OUTBOX_MAX_ATTEMPTS }).where(eq(outbox.dedupeKey, 'stale_dead_attempt'));
    const [staleJob] = await db.select().from(outbox).where(eq(outbox.dedupeKey, 'stale_dead_attempt'));
    expect(await retryDeadJob(db, admin, staleJob!.id, { simulator: failedLookupGw })).toEqual({ ok: false, error: 'NOT_DEAD' });
  });

  it('marks refund failed with failureConfirmed=true when findRefundByKey returns failed', async () => {
    const { refundRow } = await buyAndQueueRefund();
    await db.update(refunds).set({ dispatchCount: 1 }).where(eq(refunds.id, refundRow.id));
    const status = await dispatchRefundToGateway(
      db,
      { simulator: makeGateway(async () => { throw new Error('must not call refund'); }, async () => ({ ref: 're_found_fail', status: 'failed' })) },
      { refundId: refundRow.id },
    );
    expect(status).toBe('failed');
    const [after] = await db.select().from(refunds).where(eq(refunds.id, refundRow.id));
    expect(after).toMatchObject({ status: 'failed', failureConfirmed: true, gatewayRef: 're_found_fail' });
  });
});
