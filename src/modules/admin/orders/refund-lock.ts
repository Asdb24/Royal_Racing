import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import type { Viewer } from '@/modules/identity';
import {
  lockRefundDaysAndPackage,
  lockRefundInventory,
  lockRefundUsers,
  selectSettlingPayment,
} from '@/modules/payments';
import type { Currency } from '../types';
import { computeAdminRefundPreview } from './refund-preview';
import type { AdminRefundOrderError, OrderStatus } from './types';

export { lockRefundDaysAndPackage as lockRaceDaysForRefund };

export class RefundRollbackError extends Error {
  readonly payload: AdminRefundOrderError;
  constructor(payload: AdminRefundOrderError) {
    super('Refund rollback');
    this.payload = payload;
  }
}

export async function lockUsersAndVerifyAdmin(
  tdb: Db,
  actorId: string,
  buyerId: string | null,
  holderIds: readonly string[],
): Promise<Viewer> {
  const res = await lockRefundUsers(tdb, actorId, buyerId, holderIds);
  if (res.status !== 'OK' || !res.actor) {
    throw new RefundRollbackError(res.status === 'OK' ? 'UNAUTHENTICATED' : res.status);
  }
  return res.actor;
}

export async function lockOrderAndRows(
  tdb: Db,
  orderId: number,
  ref: { race_day_id: number; package_id: number | null; user_id: string | null },
) {
  const orderRow = (
    await queryRows<{
      id: number; user_id: string | null; race_day_id: number; package_id: number | null;
      status: OrderStatus; currency: Currency; total_minor: number; is_demo: boolean;
    }>(
      tdb,
      sql`SELECT id, user_id, race_day_id, package_id, status, currency, total_minor, is_demo FROM orders WHERE id = ${orderId} FOR UPDATE`,
    )
  )[0];
  const ordPkgId = orderRow?.package_id === null || orderRow?.package_id === undefined ? null : Number(orderRow.package_id);
  if (!orderRow || orderRow.user_id !== ref.user_id || Number(orderRow.race_day_id) !== ref.race_day_id || ordPkgId !== ref.package_id) {
    throw new RefundRollbackError('NOT_FOUND');
  }
  const existing = (await queryRows<{ id: number }>(tdb, sql`SELECT id FROM refunds WHERE key = ${`admin_order:${orderId}`}`))[0];
  const settling = await selectSettlingPayment(tdb, {
    id: Number(orderRow.id), currency: orderRow.currency, totalMinor: Number(orderRow.total_minor),
  });
  const inv = await lockRefundInventory(tdb, orderId);
  const preview = computeAdminRefundPreview({
    orderStatus: orderRow.status,
    currency: orderRow.currency,
    hasSettlingPayment: settling !== null,
    alreadyRefunded: Boolean(existing),
    activeResaleListingCount: inv.activeResaleListingIds.length,
    tickets: inv.allTickets.map((t) => ({ status: t.status, priceMinor: Number(t.price_minor) })),
    addOns: inv.allAddOns.map((a) => ({
      cancelledAt: a.cancelled_at ? new Date(a.cancelled_at) : null,
      totalMinor: Number(a.unit_minor) * Number(a.quantity),
    })),
  });
  return {
    orderRow,
    settling,
    preview,
    ticketRows: inv.allTickets,
    addOnRows: inv.allAddOns,
    pendingTransfers: inv.pendingTransfers,
    activeResaleListingIds: inv.activeResaleListingIds,
    now: inv.now,
  };
}
