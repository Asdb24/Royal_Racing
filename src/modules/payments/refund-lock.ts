import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { standDisplayName, type TrackDirection } from '@/lib/stand-names';
import { loadPrimaryRaceNames, toLocalizedRaceName, type InvoiceLine, type LocalizedText } from '@/modules/invoicing';
import { selectSettlingPayment } from '@/modules/payments/settling-payment';
import {
  lockRefundDaysAndPackage,
  lockRefundInventory,
  lockRefundUsers,
  preReadOrderForRefund,
} from './refund-row-locks';
import type { RefundActiveTicket, RefundDayMeta, RefundLoadContext, RefundOrderTarget } from './refund-types';

export { lockResaleListingsForOrder } from './refund-resale-lock';
export {
  lockRefundDaysAndPackage,
  lockRefundInventory,
  lockRefundUsers,
  lockTicketTransfersForOrder,
  preReadOrderForRefund,
} from './refund-row-locks';
export type {
  RefundActiveAddOn,
  RefundActiveTicket,
  RefundDayMeta,
  RefundLoadContext,
  RefundOrderPreRead,
  RefundOrderTarget,
  RefundPendingTransfer,
  RefundTxResult,
} from './refund-types';

export async function loadRefundDayMetaMap(
  tdb: Db, days: ReadonlyArray<{ id: number; on_date: string; direction: TrackDirection; venue_name_en: string; venue_name_ja: string | null }>,
): Promise<Map<number, RefundDayMeta>> {
  const raceNames = await loadPrimaryRaceNames(tdb, days.map((d) => Number(d.id)));
  const map = new Map<number, RefundDayMeta>();
  for (const d of days) {
    const id = Number(d.id);
    const venueName: LocalizedText = { en: d.venue_name_en, ja: d.venue_name_ja ?? d.venue_name_en, vi: d.venue_name_en };
    map.set(id, { onDate: d.on_date, direction: d.direction, venueName, raceName: toLocalizedRaceName(raceNames.get(id), venueName) });
  }
  return map;
}

/** What this refund cancels, and what stays on the order afterwards. */
function selectRefundScope(inv: Awaited<ReturnType<typeof lockRefundInventory>>, target: RefundOrderTarget) {
  const includeUsed = target.reason === 'race_day_cancelled';
  const inScope = (dayId: number) => target.scopeRaceDayId === undefined || Number(dayId) === target.scopeRaceDayId;
  const activeTickets = inv.allTickets.filter(
    (t): t is RefundActiveTicket => inScope(t.race_day_id) && (t.status === 'valid' || (includeUsed && t.status === 'used')),
  );
  const activeTicketIds = new Set(activeTickets.map((t) => Number(t.id)));
  const pendingTransfers = inv.pendingTransfers.filter((tr) => activeTicketIds.has(tr.ticket_id));
  const hasRemainingUsedTickets = inv.allTickets.some(
    (t) => t.status === 'used' && (!includeUsed || !inScope(t.race_day_id)),
  );
  const liveAddOns = inv.allAddOns.filter((a) => a.cancelled_at === null);
  const refundableAddOns = hasRemainingUsedTickets ? [] : liveAddOns;
  const activeAddOns = target.scopeRaceDayId === undefined
    ? refundableAddOns
    : liveAddOns.filter((a) => Number(a.race_day_id) === target.scopeRaceDayId);
  const activeAddOnIds = new Set(activeAddOns.map((a) => Number(a.id)));
  const hasRemainingActiveItems =
    inv.allTickets.some((t) => t.status !== 'cancelled' && !activeTicketIds.has(Number(t.id))) ||
    liveAddOns.some((a) => !activeAddOnIds.has(Number(a.id)));
  return { activeTickets, pendingTransfers, hasRemainingUsedTickets, activeAddOns, hasRemainingActiveItems };
}

export async function lockRefundOrderContext(
  tdb: Db, target: RefundOrderTarget,
): Promise<RefundLoadContext | { skipped: true; refundId: number | null; authError?: 'UNAUTHENTICATED' | 'FORBIDDEN' }> {
  const ref = await preReadOrderForRefund(tdb, target.orderId);
  if (!ref) return { skipped: true, refundId: null };
  // Canonical order: 1. race_days -> 2. packages -> 5. users -> 6. orders -> 7. payments -> 9..13
  const dayRows = await lockRefundDaysAndPackage(tdb, ref.dayIds, ref.package_id);
  const auth = await lockRefundUsers(tdb, target.actorId, ref.user_id, ref.holderIds);
  if (auth.status !== 'OK') return { skipped: true, refundId: null, authError: auth.status };
  const order = (await queryRows<{ id: number; user_id: string | null; status: string; currency: 'USD' | 'JPY'; total_minor: number; is_demo: boolean }>(
    tdb, sql`SELECT id, user_id, status, currency, total_minor, is_demo FROM orders WHERE id = ${target.orderId} FOR UPDATE`,
  ))[0];
  if (!order) return { skipped: true, refundId: null };
  const existing = (await queryRows<{ id: number }>(tdb, sql`SELECT id FROM refunds WHERE key = ${target.refundKey}`))[0];
  if (existing) return { skipped: true, refundId: Number(existing.id) };
  if (order.status !== 'paid' && order.status !== 'partially_refunded') return { skipped: true, refundId: null };
  const settling = await selectSettlingPayment(tdb, { id: Number(order.id), currency: order.currency, totalMinor: Number(order.total_minor) });
  if (!settling) return { skipped: true, refundId: null };
  const inv = await lockRefundInventory(tdb, Number(order.id));
  const scope = selectRefundScope(inv, target);
  if (scope.activeTickets.length === 0 && scope.activeAddOns.length === 0) return { skipped: true, refundId: null };
  const dayMetaById = await loadRefundDayMetaMap(tdb, dayRows);
  const anchor = dayMetaById.get(ref.race_day_id)!;
  return {
    raceDayId: ref.race_day_id,
    onDate: anchor.onDate,
    direction: anchor.direction,
    venueName: anchor.venueName,
    raceName: anchor.raceName,
    dayMetaById,
    orderId: Number(order.id),
    userId: order.user_id,
    isDemo: order.is_demo === true,
    currency: order.currency,
    succeededPaymentId: settling.id,
    paymentAmountMinor: settling.amountMinor,
    paymentAlreadyRefundedMinor: settling.refundedMinor,
    ...scope,
    activeResaleListingIds: inv.activeResaleListingIds,
    now: inv.now,
  };
}

export function buildRefundTicketLine(ctx: RefundLoadContext, t: RefundActiveTicket): InvoiceLine {
  const amt = Number(t.price_minor);
  const dayMeta = ctx.dayMetaById.get(Number(t.race_day_id));
  const venueName = dayMeta?.venueName ?? { en: t.venue_name_en, ja: t.venue_name_ja ?? t.venue_name_en, vi: t.venue_name_en };
  return {
    kind: 'ticket', raceName: dayMeta?.raceName ?? ctx.raceName, venueName,
    standName: standDisplayName(t.stand_code, dayMeta?.direction ?? t.direction ?? ctx.direction),
    raceDate: dayMeta?.onDate ?? t.on_date ?? ctx.onDate,
    seatLabels: t.stand_kind === 'reserved' ? [`${t.row}${Number(t.number)}`] : [],
    unitMinor: -amt, quantity: 1, totalMinor: -amt,
  };
}
