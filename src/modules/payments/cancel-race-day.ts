import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import { lockAndVerifyActor, requireActor } from '@/modules/access';
import type { Viewer } from '@/modules/identity';
import { cancelResaleListingsForRaceDay } from '@/modules/resale';
import { closeWaitlistForCancelledRaceDay } from '@/modules/waitlist';
import { cancelActiveLotteryForRaceDayTx } from './cancel-race-day-lottery';
import {
  closeLockedOnSalePackagesTx,
  lockPackagesForRaceDayCancelTx,
} from './cancel-race-day-packages';
import { releasePendingOrderOnCancelTx } from './cancel-race-day-pending';
import { refundRemainingOrderTx } from './refunds-ops';

export interface CancelledRaceDaySummary {
  expiredOrders: number;
  refundedOrders: number;
  refundedMinor: number;
  remainingPendingOrders: number;
  remainingPaidOrders: number;
}

export type CancelRaceDayResult =
  | { ok: true; value: CancelledRaceDaySummary }
  | { ok: false; error: 'UNAUTHENTICATED' | 'FORBIDDEN' | 'NOT_FOUND' };

export interface CancelRaceDayHooks {
  onBeforeOrder?: (orderId: number, phase: 'pending' | 'paid', index: number) => void | Promise<void>;
  onOrderTx?: (orderId: number, phase: 'pending' | 'paid', index: number) => void | Promise<void>;
}

async function countRemainingOrdersOnRaceDay(
  db: Db,
  raceDayId: number,
): Promise<{ remainingPendingOrders: number; remainingPaidOrders: number }> {
  const [row] = await queryRows<{ remaining_pending: number; remaining_paid: number }>(
    db,
    sql`
      SELECT
        (SELECT count(*)::int FROM orders o
          WHERE o.status = 'pending'
            AND EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id AND oi.race_day_id = ${raceDayId})
        ) AS remaining_pending,
        (SELECT count(*)::int FROM orders o
          WHERE o.status IN ('paid', 'partially_refunded')
            AND EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id AND oi.race_day_id = ${raceDayId})
            AND (
              EXISTS (SELECT 1 FROM tickets t WHERE t.order_id = o.id AND t.race_day_id = ${raceDayId} AND t.status IN ('valid', 'used'))
              OR EXISTS (
                SELECT 1 FROM order_add_ons oa
                JOIN race_day_add_ons rdao ON rdao.id = oa.race_day_add_on_id
                WHERE oa.order_id = o.id AND rdao.race_day_id = ${raceDayId} AND oa.cancelled_at IS NULL
              )
            )
        ) AS remaining_paid
    `,
  );
  return {
    remainingPendingOrders: Number(row?.remaining_pending ?? 0),
    remainingPaidOrders: Number(row?.remaining_paid ?? 0),
  };
}

async function markRaceDayCancelledWithActor(
  db: Db,
  actor: Viewer,
  raceDayId: number,
): Promise<'OK' | 'UNAUTHENTICATED' | 'FORBIDDEN' | 'NOT_FOUND'> {
  return db.transaction(async (tx) => {
    const tdb = tx as unknown as Db;
    // Canonical lock order: race_days (1) FOR UPDATE -> packages (2) FOR UPDATE -> lotteries (3) FOR UPDATE -> users (5) FOR SHARE -> lottery_entries (15) FOR UPDATE
    const locked = (await queryRows<{ status: string }>(
      tdb,
      sql`SELECT status FROM race_days WHERE id = ${raceDayId} FOR UPDATE`,
    ))[0];
    const lockedPackages = await lockPackagesForRaceDayCancelTx(tdb, raceDayId);
    const lottery = (
      await queryRows<{ id: number; status: string }>(
        tdb,
        sql`SELECT id, status FROM lotteries WHERE race_day_id = ${raceDayId} FOR UPDATE`,
      )
    )[0] ?? null;
    const txAuth = await lockAndVerifyActor(tdb, actor, 'admin');
    if (!txAuth.ok) return txAuth.error;
    if (!locked || locked.status === 'finished') return 'NOT_FOUND';
    if (locked.status !== 'cancelled') {
      await tdb.execute(sql`UPDATE race_days SET status = 'cancelled', gate_open = false, version = version + 1 WHERE id = ${raceDayId}`);
    }
    await closeLockedOnSalePackagesTx(tdb, lockedPackages);
    await cancelActiveLotteryForRaceDayTx(tdb, raceDayId, lottery);
    return 'OK';
  });
}

async function cancelPendingOrders(db: Db, raceDayId: number, hooks?: CancelRaceDayHooks): Promise<number> {
  const pendingOrders = await queryRows<{ id: number }>(
    db,
    sql`
      SELECT o.id FROM orders o
      WHERE o.status = 'pending'
        AND EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id AND oi.race_day_id = ${raceDayId})
      ORDER BY o.id
    `,
  );
  let expiredOrders = 0;
  for (let i = 0; i < pendingOrders.length; i++) {
    const orderId = Number(pendingOrders[i]!.id);
    await hooks?.onBeforeOrder?.(orderId, 'pending', i);
    try {
      await hooks?.onOrderTx?.(orderId, 'pending', i);
      if (await db.transaction((tx) => releasePendingOrderOnCancelTx(tx as unknown as Db, raceDayId, orderId))) {
        expiredOrders++;
      }
    } catch (err) {
      console.error(`cancelRaceDay pending order failed day=${raceDayId} order=${orderId}:`, err instanceof Error ? err.name : 'UnknownError');
    }
  }
  return expiredOrders;
}

async function refundPaidOrders(
  db: Db,
  raceDayId: number,
  note: string,
  hooks?: CancelRaceDayHooks,
): Promise<{ refundedOrders: number; refundedMinor: number }> {
  const paidOrders = await queryRows<{ id: number }>(
    db,
    sql`
      SELECT o.id FROM orders o
      WHERE o.status IN ('paid', 'partially_refunded')
        AND EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id AND oi.race_day_id = ${raceDayId})
        AND (
          EXISTS (SELECT 1 FROM tickets t WHERE t.order_id = o.id AND t.race_day_id = ${raceDayId} AND t.status IN ('valid', 'used'))
          OR EXISTS (
            SELECT 1 FROM order_add_ons oa
            JOIN race_day_add_ons rdao ON rdao.id = oa.race_day_add_on_id
            WHERE oa.order_id = o.id AND rdao.race_day_id = ${raceDayId} AND oa.cancelled_at IS NULL
          )
        )
      ORDER BY o.id
    `,
  );
  let refundedOrders = 0;
  let refundedMinor = 0;
  for (let i = 0; i < paidOrders.length; i++) {
    const orderId = Number(paidOrders[i]!.id);
    await hooks?.onBeforeOrder?.(orderId, 'paid', i);
    try {
      await hooks?.onOrderTx?.(orderId, 'paid', i);
      const res = await db.transaction((tx) =>
        refundRemainingOrderTx(tx as unknown as Db, {
          orderId, reason: 'race_day_cancelled', refundKey: `race_day_cancel:${raceDayId}:${orderId}`, note, scopeRaceDayId: raceDayId,
        }),
      );
      if (!res.skipped) {
        refundedOrders++;
        refundedMinor += res.refundMinor;
      }
    } catch (err) {
      console.error(`cancelRaceDay paid order failed day=${raceDayId} order=${orderId}:`, err instanceof Error ? err.name : 'UnknownError');
    }
  }
  return { refundedOrders, refundedMinor };
}

async function reconcileCancelledOrders(
  db: Db,
  raceDayId: number,
  note: string,
  hooks?: CancelRaceDayHooks,
): Promise<CancelledRaceDaySummary> {
  const expiredOrders = await cancelPendingOrders(db, raceDayId, hooks);
  await cancelResaleListingsForRaceDay(db, raceDayId);
  const refunded = await refundPaidOrders(db, raceDayId, note, hooks);
  await closeWaitlistForCancelledRaceDay(db, raceDayId);
  return { expiredOrders, ...refunded, ...(await countRemainingOrdersOnRaceDay(db, raceDayId)) };
}

export async function cancelRaceDay(
  db: Db,
  actor: Viewer | null,
  input: { raceDayId: number; note: string },
  hooks?: CancelRaceDayHooks,
): Promise<CancelRaceDayResult> {
  const preAuth = await requireActor(db, actor, 'admin');
  if (!preAuth.ok) return preAuth;
  if (!isPgId(input.raceDayId)) return { ok: false, error: 'NOT_FOUND' };
  const marked = await markRaceDayCancelledWithActor(db, preAuth.value, input.raceDayId);
  if (marked !== 'OK') return { ok: false, error: marked };
  const note = `[by ${preAuth.value.id}] ${input.note.trim() || 'Race day cancelled'}`;
  return { ok: true, value: await reconcileCancelledOrders(db, input.raceDayId, note, hooks) };
}

export async function reconcileCancelledRaceDay(
  db: Db,
  input: { raceDayId: number; note: string; actorId?: string },
  hooks?: CancelRaceDayHooks,
): Promise<{ ok: true; value: CancelledRaceDaySummary } | { ok: false; error: 'NOT_FOUND' | 'NOT_CANCELLED' }> {
  if (!isPgId(input.raceDayId)) return { ok: false, error: 'NOT_FOUND' };
  const [day] = await queryRows<{ status: string }>(
    db,
    sql`SELECT status FROM race_days WHERE id = ${input.raceDayId}`,
  );
  if (!day) return { ok: false, error: 'NOT_FOUND' };
  if (day.status !== 'cancelled') return { ok: false, error: 'NOT_CANCELLED' };
  const status = await db.transaction(async (tx) => {
    const tdb = tx as unknown as Db;
    // Canonical lock order: race_days (1) FOR UPDATE -> packages (2) FOR UPDATE -> lotteries (3) FOR UPDATE
    const [locked] = await queryRows<{ status: string }>(
      tdb,
      sql`SELECT status FROM race_days WHERE id = ${input.raceDayId} FOR UPDATE`,
    );
    if (!locked) return 'NOT_FOUND' as const;
    if (locked.status !== 'cancelled') return 'NOT_CANCELLED' as const;
    const lockedPackages = await lockPackagesForRaceDayCancelTx(tdb, input.raceDayId);
    await closeLockedOnSalePackagesTx(tdb, lockedPackages);
    await cancelActiveLotteryForRaceDayTx(tdb, input.raceDayId);
    return 'OK' as const;
  });
  if (status !== 'OK') return { ok: false, error: status };
  const note = `[by ${input.actorId ?? 'system:jobs'}] ${input.note.trim() || 'Automatic refund for cancelled race day'}`;
  return { ok: true, value: await reconcileCancelledOrders(db, input.raceDayId, note, hooks) };
}
