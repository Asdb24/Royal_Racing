import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { orders, outbox, seatClaims, waitlistEntries } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { adminRefundOrder } from '@/modules/admin';
import { holdPackageSeats } from '@/modules/booking';
import { runDemoReset } from '@/modules/demo';
import { settlePayment } from '@/modules/payments';
import { cancelPackageOrder } from '@/modules/tickets';
import { advanceWaitlistForStand } from '@/modules/waitlist';
import { createOnSalePackage, dbNow, insertOpenPayment, seedPackageWorld, type PackageTestWorld } from './package-test-fixtures';

let db: Db;
let fx: PackageTestWorld;
let packageId: number;

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedPackageWorld(db);
  packageId = await createOnSalePackage(db, fx.admin, fx);
});

async function wait(userId: string, raceDayId: number, isDemo = false) {
  const [row] = await db.insert(waitlistEntries).values({
    userId, raceDayId, standId: fx.finishStandId, venueId: fx.venueId, quantity: 1, currency: 'JPY', isDemo,
  }).returning();
  return row!.id;
}

async function holdBundle(userId: string, ref: string) {
  const hold = await holdPackageSeats(db, { userId, packageId, seatIds: [fx.finishSeats[0]!], locale: 'en' });
  if (!hold.ok) throw new Error(`hold failed: ${hold.error.code}`);
  await insertOpenPayment(db, hold.value.orderId, ref, hold.value.totalMinor);
  return hold.value;
}

async function pay(ref: string, amountMinor: number) {
  return settlePayment(db, {
    gateway: 'simulator', eventId: `ev-${ref}`, gatewayRef: ref, type: 'succeeded',
    amountMinor, currency: 'JPY', chargeRef: `ch-${ref}`, paidAt: await dbNow(db),
  });
}

async function advanceJobs() {
  const rows = await db.select().from(outbox).where(eq(outbox.kind, 'advance_waitlist'));
  return rows.map((r) => Number((r.payload as { raceDayId: number }).raceDayId)).sort((a, b) => a - b);
}

describe('bundles and the waiting list', () => {
  it('does not sell a bundle past somebody waiting on its second day', async () => {
    await wait(fx.users[1]!, fx.dayIds[1]);
    const input = { userId: fx.users[0]!, packageId, locale: 'en' as const };
    expect(await holdPackageSeats(db, { ...input, seatIds: [fx.finishSeats[0]!] }))
      .toEqual({ ok: false, error: { code: 'WAITLIST_ACTIVE', standIds: [fx.finishStandId] } });
    expect(await db.select().from(orders)).toHaveLength(0);
    expect((await holdPackageSeats(db, { ...input, seatIds: [fx.mainSeats[0]!] })).ok).toBe(true);
  });

  it('keeps selling to real buyers when only a demo visitor waits', async () => {
    await wait(fx.demoUser, fx.dayIds[1], true);
    expect((await holdPackageSeats(db, { userId: fx.users[0]!, packageId, seatIds: [fx.finishSeats[0]!], locale: 'en' })).ok).toBe(true);
  });

  it('refunds a late bundle payment when somebody started waiting on the second day', async () => {
    const hold = await holdBundle(fx.users[0]!, 'late-wait');
    await db.execute(sql`UPDATE orders SET status = 'expired' WHERE id = ${hold.orderId}`);
    await db.execute(sql`DELETE FROM seat_claims WHERE order_id = ${hold.orderId}`);
    await wait(fx.users[1]!, fx.dayIds[1]);
    expect(await pay('late-wait', hold.totalMinor)).toBe('REFUNDED');
    expect(await db.select().from(seatClaims)).toHaveLength(0);
  });

  it('calls the queue of every day when the buyer cancels the whole bundle', async () => {
    const hold = await holdBundle(fx.users[0]!, 'cancel-wait');
    expect(await pay('cancel-wait', hold.totalMinor)).toBe('PAID');
    const entryId = await wait(fx.users[1]!, fx.dayIds[1]);
    expect((await cancelPackageOrder(db, { userId: fx.users[0]!, orderCode: hold.code, expectedAmountMinor: hold.totalMinor })).ok).toBe(true);
    expect(await advanceJobs()).toEqual([fx.dayIds[0], fx.dayIds[1]]);
    await advanceWaitlistForStand(db, fx.dayIds[1], fx.finishStandId, { isDemo: false });
    expect((await db.select().from(waitlistEntries).where(eq(waitlistEntries.id, entryId)))[0]?.status).toBe('offered');
  });

  it('calls the queue of every day when staff refund a bundle', async () => {
    const hold = await holdBundle(fx.users[0]!, 'refund-wait');
    expect(await pay('refund-wait', hold.totalMinor)).toBe('PAID');
    expect((await adminRefundOrder(db, fx.admin, { orderId: hold.orderId, expectedAmountMinor: hold.totalMinor, note: 'goodwill' })).ok).toBe(true);
    expect(await advanceJobs()).toEqual([fx.dayIds[0], fx.dayIds[1]]);
  });

  it('calls only the queues of days still on sale when a payment arrives for the wrong amount', async () => {
    const hold = await holdBundle(fx.users[0]!, 'short-pay');
    await db.execute(sql`UPDATE race_days SET status = 'closed' WHERE id = ${fx.dayIds[0]}`);
    expect(await pay('short-pay', hold.totalMinor - 1)).toBe('REFUNDED');
    expect(await db.select().from(seatClaims)).toHaveLength(0);
    expect(await advanceJobs()).toEqual([fx.dayIds[1]]);
  });

  it('clears demo queues at night and keeps real ones', async () => {
    await wait(fx.demoUser, fx.dayIds[0], true);
    await wait(fx.demoUser, fx.dayIds[1], true);
    const real = await wait(fx.users[1]!, fx.dayIds[1]);
    const reset = await runDemoReset(db, { demoMode: true, dataDir: null });
    expect(reset.ok && reset.value.deletedDemoWaitlistEntries).toBe(2);
    expect((await db.select().from(waitlistEntries)).map((e) => e.id)).toEqual([real]);
  });
});
