import { eq, sql } from 'drizzle-orm';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { orders, outbox, payments, seatClaims } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { holdPackageSeats, holdSeats } from '@/modules/booking';
import { cancelPackageOrder } from '@/modules/tickets';
import { settlePayment } from '@/modules/payments';
import { closePendingBundleOrders, closePendingResaleOrdersOfSeller } from '@/modules/payments/cancel-race-day-pending';
import { changePackageStatus } from './index';
import { createOnSalePackage, dbNow, insertOpenPayment, seedPackageWorld, type PackageTestWorld } from './package-test-fixtures';

let db: Db;
let fx: PackageTestWorld;

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedPackageWorld(db);
});

async function holdBundle(userIndex: number, seatIndex: number, packageId: number, ref: string) {
  const held = await holdPackageSeats(db, { userId: fx.users[userIndex]!, packageId, seatIds: [fx.finishSeats[seatIndex]!], locale: 'en' });
  if (!held.ok) throw new Error(JSON.stringify(held.error));
  await insertOpenPayment(db, held.value.orderId, ref, held.value.totalMinor);
  return held.value;
}

/** The same database, except that the nth call of one method fails. */
function failing(method: 'transaction' | 'execute', nth: number): Db {
  let calls = 0;
  return new Proxy(db, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (key !== method || typeof value !== 'function') return value;
      return (...args: unknown[]) => (++calls === nth ? Promise.reject(new Error('connection lost')) : Reflect.apply(value, target, args) as unknown);
    },
  });
}

const payBundle = async (held: { totalMinor: number }, ref: string) =>
  settlePayment(db, {
    gateway: 'simulator', eventId: `ev-${ref}`, gatewayRef: ref, type: 'succeeded',
    amountMinor: held.totalMinor, currency: 'JPY', chargeRef: `ch-${ref}`, paidAt: await dbNow(db),
  });

const statusOf = async (orderId: number) => (await db.select().from(orders).where(eq(orders.id, orderId)))[0]!.status;

it('closes every unpaid order of a cancelled bundle, frees its seats and wakes the waiting lists', async () => {
  const packageId = await createOnSalePackage(db, fx.admin, fx);
  const first = await holdBundle(0, 0, packageId, 'sim-pc-1');
  const second = await holdBundle(1, 1, packageId, 'sim-pc-2');
  const single = await holdSeats(db, { userId: fx.users[2]!, raceDayId: fx.dayIds[0], seatIds: [fx.finishSeats[2]!], locale: 'en' });
  if (!single.ok) throw new Error('hold failed');

  expect((await changePackageStatus(db, fx.admin, { packageId, from: 'on_sale', to: 'cancelled', expectedVersion: 3 })).ok).toBe(true);

  for (const order of [first, second]) {
    expect(await statusOf(order.orderId)).toBe('cancelled');
    expect(await db.select().from(seatClaims).where(eq(seatClaims.orderId, order.orderId))).toEqual([]);
    const [payment] = await db.select().from(payments).where(eq(payments.orderId, order.orderId));
    expect(payment!.status).toBe('expired');
    expect(await db.select().from(outbox).where(eq(outbox.dedupeKey, `expire_payment:${payment!.id}`))).toHaveLength(1);
  }
  const woken = await db.select().from(outbox).where(eq(outbox.kind, 'advance_waitlist'));
  expect(new Set(woken.map((job) => (job.payload as { raceDayId: number }).raceDayId))).toEqual(new Set([fx.dayIds[0], fx.dayIds[1]]));
  expect(await statusOf(single.value.orderId)).toBe('pending');
});

it('tells a run-out order from a cancelled one, keeps paid orders, and stays on the demo side', async () => {
  const packageId = await createOnSalePackage(db, fx.admin, fx);
  const ranOut = await holdBundle(0, 0, packageId, 'sim-pc-5');
  const paid = await holdBundle(1, 1, packageId, 'sim-pc-6');
  const demo = await holdBundle(2, 2, packageId, 'sim-pc-7');
  expect(await payBundle(paid, 'sim-pc-6')).toBe('PAID');
  await db.execute(sql`UPDATE orders SET expires_at = clock_timestamp() - interval '1 second' WHERE id = ${ranOut.orderId}`);
  await db.execute(sql`UPDATE orders SET is_demo = true WHERE id = ${demo.orderId}`);

  expect((await changePackageStatus(db, fx.admin, { packageId, from: 'on_sale', to: 'cancelled', expectedVersion: 3 })).ok).toBe(true);

  expect(await statusOf(ranOut.orderId)).toBe('expired');
  expect(await statusOf(demo.orderId)).toBe('cancelled');
  expect(await statusOf(paid.orderId)).toBe('paid');
  const woken = await db.select().from(outbox).where(eq(outbox.kind, 'advance_waitlist'));
  const sides = woken.map((job) => `${job.dedupeKey.endsWith(`:${demo.orderId}`)}:${String((job.payload as { isDemo: boolean }).isDemo)}`);
  expect(new Set(sides)).toEqual(new Set(['true:true', 'false:false']));
});

it('still reports the bundle as cancelled when tidying up its unpaid orders fails', async () => {
  const log = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const packageId = await createOnSalePackage(db, fx.admin, fx);
  const first = await holdBundle(0, 0, packageId, 'sim-pc-8');
  const second = await holdBundle(1, 1, packageId, 'sim-pc-9');

  expect((await changePackageStatus(failing('transaction', 2), fx.admin, { packageId, from: 'on_sale', to: 'cancelled', expectedVersion: 3 })).ok).toBe(true);
  expect([await statusOf(first.orderId), await statusOf(second.orderId)]).toEqual(['pending', 'cancelled']);

  expect(await closePendingBundleOrders(failing('execute', 1), packageId)).toBe(0);
  expect(await closePendingResaleOrdersOfSeller(failing('execute', 1), first.orderId)).toBe(0);
  expect(log.mock.calls.map(([line]) => (JSON.parse(String(line)) as { event: string }).event))
    .toEqual(['orders.close_pending_failed', 'orders.close_pending_failed', 'orders.close_pending_failed']);
  log.mockRestore();
});

it('lets people who are already paying finish when a bundle is only closed', async () => {
  const packageId = await createOnSalePackage(db, fx.admin, fx);
  const held = await holdBundle(0, 0, packageId, 'sim-pc-3');
  expect((await changePackageStatus(db, fx.admin, { packageId, from: 'on_sale', to: 'closed', expectedVersion: 3 })).ok).toBe(true);
  expect(await statusOf(held.orderId)).toBe('pending');
});

it('keeps a bundle order paid when the venue gives nothing back', async () => {
  const packageId = await createOnSalePackage(db, fx.admin, fx);
  const held = await holdBundle(0, 0, packageId, 'sim-pc-4');
  expect(await payBundle(held, 'sim-pc-4')).toBe('PAID');
  await db.execute(sql`UPDATE race_days SET first_race_at = clock_timestamp() + interval '72 hours', refund_policy = '{"fullBeforeHours":168,"partialBeforeHours":48,"partialBps":0}'::jsonb WHERE id = ${fx.dayIds[0]}`);
  expect(await cancelPackageOrder(db, { userId: fx.users[0]!, orderCode: held.code, expectedAmountMinor: 0 }))
    .toEqual({ ok: true, value: { refundMinor: 0, cancelledTicketCount: 2 } });
  expect(await statusOf(held.orderId)).toBe('paid');
});
