import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { orders, seatClaims } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import {
  createLottery,
  drawLottery,
  holdBallotSeats,
  submitBallotEntry,
} from '@/modules/ballot';
import {
  dbNow,
  seedBallotWorld,
  shiftLotteryPastClose,
  TEST_BALLOT_SECRET,
  type BallotTestWorld,
} from '@/modules/ballot/ballot-test-fixtures';
import { extendHold } from './index';
import { generateOrderCode } from './order-code';

let db: Db;
let fx: BallotTestWorld;

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedBallotWorld(db);
});

async function seedWonHold() {
  const now = await dbNow(db);
  const created = await createLottery(db, fx.admin, {
    raceDayId: fx.raceDayId,
    registrationOpensAt: new Date(now.getTime() - 60_000),
    registrationClosesAt: new Date(now.getTime() + 3_600_000),
  }, { masterSecret: TEST_BALLOT_SECRET });
  if (!created.ok) throw new Error('create failed');
  const entry = await submitBallotEntry(db, {
    userId: fx.users[0]!,
    lotteryId: created.value.lotteryId,
    standId: fx.finishStandId,
    quantity: 2,
  });
  if (!entry.ok) throw new Error('entry failed');
  await shiftLotteryPastClose(db, created.value.lotteryId);
  expect((await drawLottery(db, fx.admin, created.value.lotteryId, { masterSecrets: [TEST_BALLOT_SECRET] })).ok).toBe(true);
  const hold = await holdBallotSeats(db, {
    userId: fx.users[0]!,
    entryId: entry.value.entryId,
    seatIds: [fx.finishSeats[0]!],
    locale: 'en',
  });
  if (!hold.ok) throw new Error('hold failed');
  return { lotteryId: created.value.lotteryId, entryId: entry.value.entryId, order: hold.value };
}

async function claimExpiriesOf(orderId: number): Promise<Array<number | null>> {
  const rows = await db
    .select({ expiresAt: seatClaims.expiresAt })
    .from(seatClaims)
    .where(eq(seatClaims.orderId, orderId));
  return rows.map((r) => (r.expiresAt ? r.expiresAt.getTime() : null));
}

describe('extendHold ballot entry guard (C18)', () => {
  it('succeeds while ballot entry is won and caps expiry at entry claim_expires_at', async () => {
    const { entryId, order } = await seedWonHold();
    const now = await dbNow(db);
    const entryCap = new Date(now.getTime() + 18 * 60_000);
    await db.execute(sql`
      UPDATE lottery_entries SET claim_expires_at = ${entryCap.toISOString()}::timestamptz WHERE id = ${entryId}
    `);
    const extended = await extendHold(db, { userId: fx.users[0]!, orderId: order.orderId });
    expect(extended.ok).toBe(true);
    if (!extended.ok) return;
    expect(extended.value.expiresAt.getTime()).toBe(entryCap.getTime());
    expect(await claimExpiriesOf(order.orderId)).toEqual([entryCap.getTime()]);
  });

  it('returns EXPIRED when ballot entry is already claimed by another order', async () => {
    const { entryId, order } = await seedWonHold();
    const now = await dbNow(db);
    const [otherOrder] = await db.insert(orders).values({
      code: generateOrderCode(),
      userId: fx.users[0]!,
      raceDayId: fx.raceDayId,
      status: 'paid',
      currency: 'JPY',
      totalMinor: order.totalMinor,
      locale: 'en',
      expiresAt: new Date(now.getTime() + 600_000),
      lotteryEntryId: entryId,
    }).returning({ id: orders.id });
    await db.execute(sql`
      UPDATE lottery_entries SET status = 'claimed'::lottery_entry_status, order_id = ${otherOrder!.id} WHERE id = ${entryId}
    `);
    const res = await extendHold(db, { userId: fx.users[0]!, orderId: order.orderId });
    expect(res).toEqual({ ok: false, error: 'EXPIRED' });
    const [after] = await db.select().from(orders).where(eq(orders.id, order.orderId));
    expect(after?.expiresAt.getTime()).toBe(order.expiresAt.getTime());
    expect(after?.extensions).toBe(0);
    expect(await claimExpiriesOf(order.orderId)).toEqual([order.expiresAt.getTime()]);
  });

  it('returns EXPIRED when entry claim_expires_at has passed even if lottery claim_ends_at is future', async () => {
    const { entryId, order } = await seedWonHold();
    await db.execute(sql`
      UPDATE lottery_entries SET claim_expires_at = clock_timestamp() - interval '1 minute' WHERE id = ${entryId}
    `);
    const res = await extendHold(db, { userId: fx.users[0]!, orderId: order.orderId });
    expect(res).toEqual({ ok: false, error: 'EXPIRED' });
    expect(await claimExpiriesOf(order.orderId)).toEqual([order.expiresAt.getTime()]);
  });
});
