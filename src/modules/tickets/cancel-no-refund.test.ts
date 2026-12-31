import { eq, sql } from 'drizzle-orm';
import { beforeEach, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { orders, refunds, tickets } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { getAdminRaceDay } from '@/modules/admin';
import { buyReservedTicket, seedResaleWorld, type ResaleTestWorld } from '@/modules/resale/resale-test-fixtures';
import { cancelTicket, recallTransfer } from './index';

let db: Db;
let fx: ResaleTestWorld;

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedResaleWorld(db);
});

const buyTwo = () =>
  buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!, fx.finishSeats[1]!] });
const realAdmin = () => ({
  id: fx.admin, name: 'Real Admin', email: 'admin@example.com', emailVerified: true, role: 'admin' as const, locale: 'en' as const, isDemo: false,
});
const statusOf = async (orderId: number) => (await db.select().from(orders).where(eq(orders.id, orderId)))[0]!.status;
/** The race is 72 hours away, inside the window where this venue now gives nothing back. */
const stopPartialRefunds = () =>
  db.execute(sql`UPDATE race_days SET refund_policy = '{"fullBeforeHours":168,"partialBeforeHours":48,"partialBps":0}'::jsonb WHERE id = ${fx.raceDayId}`);

it('never calls an order refunded when no money went back', async () => {
  const bought = await buyTwo();
  await stopPartialRefunds();
  for (const ticketCode of bought.ticketCodes) {
    expect(await cancelTicket(db, { userId: fx.seller, ticketCode, expectedAmountMinor: 0 })).toEqual({ ok: true, value: { refundMinor: 0 } });
    expect(await statusOf(bought.orderId)).toBe('paid');
  }
  expect((await db.select().from(tickets).where(eq(tickets.orderId, bought.orderId))).every((t) => t.status === 'cancelled')).toBe(true);
  expect(await db.select().from(refunds)).toEqual([]);
});

it('stays partly refunded when the last ticket is cancelled for nothing', async () => {
  const bought = await buyTwo();
  expect((await cancelTicket(db, { userId: fx.seller, ticketCode: bought.ticketCodes[0]!, expectedAmountMinor: 5_000 })).ok).toBe(true);
  expect(await statusOf(bought.orderId)).toBe('partially_refunded');
  await stopPartialRefunds();
  expect((await cancelTicket(db, { userId: fx.seller, ticketCode: bought.ticketCodes[1]!, expectedAmountMinor: 0 })).ok).toBe(true);
  expect(await statusOf(bought.orderId)).toBe('partially_refunded');
});

it('keeps the order paid when half of a one yen ticket rounds down to nothing, and stops counting it as live', async () => {
  await db.execute(sql`UPDATE race_day_stands SET price_minor = 1 WHERE race_day_id = ${fx.raceDayId}`);
  const bought = await buyTwo();
  const live = async () => {
    const day = await getAdminRaceDay(db, realAdmin(), fx.raceDaySlug);
    return day.ok && day.value ? [day.value.activeOrderCount, day.value.totalOrderCount] : null;
  };
  expect((await cancelTicket(db, { userId: fx.seller, ticketCode: bought.ticketCodes[0]!, expectedAmountMinor: 0 })).ok).toBe(true);
  expect(await live()).toEqual([1, 1]);
  expect((await cancelTicket(db, { userId: fx.seller, ticketCode: bought.ticketCodes[1]!, expectedAmountMinor: 0 })).ok).toBe(true);
  expect(await statusOf(bought.orderId)).toBe('paid');
  expect(await live()).toEqual([0, 1]);

  await db.execute(sql`INSERT INTO order_add_ons (order_id, race_day_add_on_id, quantity, unit_minor, currency) SELECT ${bought.orderId}, id, 1, price_minor, currency FROM race_day_add_ons WHERE race_day_id = ${fx.raceDayId} LIMIT 1`);
  expect(await live()).toEqual([1, 1]);
  await db.execute(sql`UPDATE order_add_ons SET cancelled_at = clock_timestamp()`);
  expect(await live()).toEqual([0, 1]);
});

it.each([2_147_483_648, 99_999_999_999, 0, 1.5])('answers "not found" for transfer number %s, which no row can have', async (transferId) => {
  expect(await recallTransfer(db, { actorId: fx.seller, transferId })).toEqual({ ok: false, error: 'NOT_FOUND' });
});
