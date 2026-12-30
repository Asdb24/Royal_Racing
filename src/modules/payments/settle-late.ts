import { and, eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { orders, refunds, seatClaims } from '@/db/schema';
import {
  deleteHeldClaimsAndEnqueueWaitlist,
  findWaitlistBlockedStands,
  type RaceDayStandPair,
} from '@/modules/booking';
import { issueInvoice } from '@/modules/invoicing';
import { enqueue } from '@/modules/outbox';
import { issueTicketsForOrder } from '@/modules/tickets';
import type { Currency, SettleHooks } from './events';

export type RefundReason = 'late_payment' | 'amount_mismatch';

export interface RefundOutcomeInput {
  orderId: number; userId: string | null; paymentId: number; amountMinor: number;
  currency: Currency; reason: RefundReason; refundKey: string; note: string;
  nextOrderStatus?: 'refunded' | 'cancelled'; releaseHeldClaims: boolean;
  sendLateMail: boolean; lateMailReason?: string;
  /** Race days still on sale: only their freed seats go to the waiting list. */
  openRaceDayIds?: readonly number[]; isDemo?: boolean;
}

export async function recordRefundOutcome(
  tdb: Db,
  input: RefundOutcomeInput,
  hooks?: SettleHooks,
): Promise<'REFUNDED'> {
  if (input.releaseHeldClaims) {
    await deleteHeldClaimsAndEnqueueWaitlist(tdb, input.orderId, {
      reason: 'late_refund',
      refId: input.paymentId,
      isDemo: input.isDemo === true,
      onlyRaceDayIds: input.openRaceDayIds ?? [],
    });
  }
  if (input.nextOrderStatus) {
    await tdb.update(orders).set({ status: input.nextOrderStatus }).where(eq(orders.id, input.orderId));
  }
  const [inserted] = await tdb
    .insert(refunds)
    .values({
      paymentId: input.paymentId, orderId: input.orderId, amountMinor: input.amountMinor,
      reason: input.reason, note: input.note, key: input.refundKey, status: 'queued', attempt: 1,
    })
    .onConflictDoNothing({ target: refunds.key })
    .returning({ id: refunds.id });
  const refundId = inserted?.id ?? (await tdb.select({ id: refunds.id }).from(refunds).where(eq(refunds.key, input.refundKey)))[0]!.id;
  await hooks?.onStep?.('after_refund_insert');
  await enqueue(tdb, { kind: 'send_refund', payload: { refundId, attempt: 1 }, dedupeKey: `send_refund:${refundId}:1` });
  if (input.sendLateMail && input.userId) {
    await enqueue(tdb, {
      kind: 'late_refund_mail',
      payload: {
        orderId: input.orderId, refundId, paymentId: input.paymentId,
        amountMinor: input.amountMinor, currency: input.currency, reason: input.lateMailReason ?? input.reason,
      },
      dedupeKey: `late_refund_mail:${input.paymentId}`,
    });
  }
  await hooks?.onStep?.('after_outbox_enqueue');
  return 'REFUNDED';
}

export async function finalizePaidOrder(
  tdb: Db,
  input: {
    orderId: number; userId: string; paymentId: number;
    items: ReadonlyArray<{ orderItemId: number; raceDayId: number; seatId: number }>;
    late: boolean; now: Date; lotteryEntryId?: number | null; hooks?: SettleHooks;
  },
): Promise<'PAID' | 'PAID_LATE'> {
  if (input.late) {
    const sorted = [...input.items].sort((a, b) => a.raceDayId - b.raceDayId || a.seatId - b.seatId);
    const valuesSql = sql.join(
      sorted.map((item) => sql`(${item.raceDayId}::int, ${item.seatId}::int, ${input.userId}::text, ${input.orderId}::int, NULL::int, 'sold'::seat_claim_state, NULL::timestamptz)`),
      sql`, `,
    );
    await tdb.execute(sql`
      INSERT INTO seat_claims (race_day_id, seat_id, user_id, order_id, waitlist_entry_id, state, expires_at)
      VALUES ${valuesSql}
      ON CONFLICT (race_day_id, seat_id) DO UPDATE SET
        user_id = EXCLUDED.user_id, order_id = EXCLUDED.order_id, waitlist_entry_id = NULL, state = 'sold', expires_at = NULL
    `);
  } else {
    await tdb.update(seatClaims).set({ state: 'sold', expiresAt: null }).where(and(eq(seatClaims.orderId, input.orderId), eq(seatClaims.state, 'held')));
  }
  await input.hooks?.onStep?.('after_claims_update');
  await tdb.update(orders).set({ status: 'paid' }).where(eq(orders.id, input.orderId));
  await issueTicketsForOrder(tdb, { orderId: input.orderId, holderId: input.userId, items: input.items });
  await input.hooks?.onStep?.('after_tickets_issue');
  if (input.lotteryEntryId !== null && input.lotteryEntryId !== undefined) {
    const claimed = await queryRows<{ id: number }>(
      tdb,
      sql`
        UPDATE lottery_entries
        SET status = 'claimed', order_id = ${input.orderId}, resolved_at = ${input.now.toISOString()}::timestamptz
        WHERE id = ${input.lotteryEntryId} AND status = 'won'
        RETURNING id
      `,
    );
    if (claimed.length === 0) {
      throw new Error('Ballot entry could not be claimed');
    }
  }
  const invoice = await issueInvoice(tdb, input.orderId, { paymentId: input.paymentId, issuedAt: input.now });
  await input.hooks?.onStep?.('after_invoice_issue');
  await enqueue(tdb, { kind: 'order_paid_mail', payload: { orderId: input.orderId, invoiceId: invoice.id }, dedupeKey: `order_paid_mail:${input.orderId}` });
  await input.hooks?.onStep?.('after_outbox_enqueue');
  return input.late ? 'PAID_LATE' : 'PAID';
}

async function hasAddOnCapacityForLateOrder(tdb: Db, orderId: number, nowIso: string): Promise<boolean> {
  const rows = await queryRows<{ quantity: number; capacity: number; used_by_others: number }>(
    tdb,
    sql`
      SELECT oa.quantity, rdao.capacity,
        COALESCE((
          SELECT sum(oa2.quantity)::int FROM order_add_ons oa2
          JOIN orders o2 ON o2.id = oa2.order_id
          WHERE oa2.race_day_add_on_id = oa.race_day_add_on_id
            AND oa2.order_id <> ${orderId} AND oa2.cancelled_at IS NULL
            AND (o2.status IN ('paid', 'partially_refunded') OR (o2.status = 'pending' AND o2.expires_at > ${nowIso}::timestamptz))
        ), 0) AS used_by_others
      FROM order_add_ons oa JOIN race_day_add_ons rdao ON rdao.id = oa.race_day_add_on_id
      WHERE oa.order_id = ${orderId} AND oa.cancelled_at IS NULL
    `,
  );
  return rows.every((r) => Number(r.used_by_others) + Number(r.quantity) <= Number(r.capacity));
}

export async function checkLateReclaimEligibility(
  tdb: Db,
  input: {
    orderId: number; userId: string;
    items: ReadonlyArray<{ raceDayId: number; seatId: number }>;
    now: Date; ticketsPerDay: number;
    standPairs: ReadonlyArray<RaceDayStandPair>; isDemo: boolean;
  },
): Promise<string | null> {
  const nowIso = input.now.toISOString();
  const countByDay = new Map<number, number>();
  for (const item of input.items) {
    countByDay.set(item.raceDayId, (countByDay.get(item.raceDayId) ?? 0) + 1);
  }
  for (const [dayId, needed] of countByDay.entries()) {
    const heldCountRows = await queryRows<{ c: number }>(
      tdb,
      sql`
        SELECT (
          (SELECT count(*)::int FROM seat_claims
            WHERE user_id = ${input.userId} AND race_day_id = ${dayId}
              AND (order_id IS NULL OR order_id <> ${input.orderId})
              AND (state = 'sold' OR expires_at > ${nowIso}::timestamptz))
          +
          (SELECT count(*)::int FROM resale_listings rl
            JOIN orders o2 ON o2.id = rl.held_by_order_id
            WHERE o2.user_id = ${input.userId} AND rl.race_day_id = ${dayId}
              AND o2.id <> ${input.orderId}
              AND rl.status = 'held' AND rl.hold_expires_at > ${nowIso}::timestamptz
              AND o2.status = 'pending')
        ) AS c
      `,
    );
    if (Number(heldCountRows[0]!.c) + needed > input.ticketsPerDay) return 'ticket_limit_exceeded';
  }
  if (!(await hasAddOnCapacityForLateOrder(tdb, input.orderId, nowIso))) return 'add_on_sold_out';
  if ((await findWaitlistBlockedStands(tdb, input.standPairs, { actorIsDemo: input.isDemo })).length > 0) return 'waitlist_active';
  const pairSql = sql.join(input.items.map((i) => sql`(${i.raceDayId}::int, ${i.seatId}::int)`), sql`, `);
  const blockedSeats = await queryRows<{ seat_id: number }>(
    tdb,
    sql`
      SELECT seat_id FROM seat_claims
      WHERE (race_day_id, seat_id) IN (${pairSql})
        AND (order_id IS NULL OR order_id <> ${input.orderId})
        AND (state IN ('sold', 'waitlist_held') OR expires_at > ${nowIso}::timestamptz)
    `,
  );
  return blockedSeats.length > 0 ? 'seats_taken' : null;
}
