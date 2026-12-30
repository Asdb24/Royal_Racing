import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { standDisplayName, type TrackDirection } from '@/lib/stand-names';
import { loadPrimaryRaceName, type InvoiceLine, type LocalizedText } from '@/modules/invoicing';
import { selectSettlingPayment } from '@/modules/payments/settling-payment';
import { quoteRefund, type RefundPolicy, type RefundQuote } from './refund-policy';
import { stripTransferInviteSealedToken } from './transfer-queries';

export type RaceDayStatus = 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled';
export type CancelTicketError =
  | 'NOT_FOUND'
  | 'ALREADY_USED'
  | 'ALREADY_CANCELLED'
  | 'TOO_LATE'
  | 'AMOUNT_CHANGED'
  | 'RACE_DAY_CANCELLED'
  | 'TICKET_TRANSFERRED'
  | 'TRANSFER_PENDING'
  | 'BUNDLE_MUST_CANCEL_WHOLE'
  | 'TICKET_ON_RESALE'
  | 'LAST_TICKET_WITH_ADD_ONS';

export class CancelRollback extends Error {
  readonly code: CancelTicketError;
  constructor(code: CancelTicketError) {
    super(code);
    this.code = code;
  }
}

export interface ActiveAddOnRow {
  id: number; kind: 'parking' | 'meal' | 'shuttle';
  nameEn: string; nameJa: string; nameVi: string; quantity: number; unitMinor: number;
}

export interface TicketCancelContext {
  raceDayId: number; raceDayStatus: RaceDayStatus; onDate: string; direction: TrackDirection; firstRaceAt: Date; policy: RefundPolicy;
  venueName: LocalizedText; raceName: LocalizedText; orderId: number; orderIsDemo: boolean; currency: 'USD' | 'JPY';
  targetTicket: {
    id: number; code: string; seatId: number; standId: number; status: 'valid' | 'used' | 'cancelled';
    holderId: string | null; priceMinor: number; standCode: 'bend' | 'main' | 'finish' | 'standing';
    standKind: 'reserved' | 'general'; row: string; number: number;
  };
  activePendingTransferId: number | null;
  isTargetOnResale: boolean;
  otherActiveCount: number;
  otherActiveNonListedCount: number;
  activeAddOns: ActiveAddOnRow[];
  succeededPaymentId: number; collectedMinor: number; alreadyRefundedMinor: number; now: Date;
}

/** Shared exact refund math for both `listTickets` preview and `cancelTicket` enforcement. */
export function sumTicketAndAddOnRefund(input: {
  ticketPriceMinor: number; addOnLineTotals: readonly number[];
  firstRaceAt: Date; now: Date; policy: RefundPolicy;
}): RefundQuote {
  const base = quoteRefund({ paidMinor: input.ticketPriceMinor, firstRaceAt: input.firstRaceAt, now: input.now, policy: input.policy });
  if (!base.allowed) return { allowed: false };
  let total = base.amountMinor;
  for (const linePaid of input.addOnLineTotals) {
    const q = quoteRefund({ paidMinor: linePaid, firstRaceAt: input.firstRaceAt, now: input.now, policy: input.policy });
    if (!q.allowed) return { allowed: false };
    total += q.amountMinor;
  }
  return { allowed: true, amountMinor: total, bps: base.bps };
}

async function resolvePendingTransfersOnCancelTx(
  tdb: Db,
  ticketId: number,
  now: Date,
  pendingRows: ReadonlyArray<{ id: number; expires_at: Date | string }>,
): Promise<number | null> {
  let activePendingTransferId: number | null = null;
  for (const row of pendingRows) {
    if (new Date(row.expires_at).getTime() > now.getTime()) {
      activePendingTransferId = Number(row.id);
    } else {
      const id = Number(row.id);
      await tdb.execute(sql`
        UPDATE ticket_transfers
        SET status = 'expired'::ticket_transfer_status, resolved_at = ${now}
        WHERE id = ${id}
      `);
      await stripTransferInviteSealedToken(tdb, id);
    }
  }
  void ticketId;
  return activePendingTransferId;
}

async function loadCancelMetadata(tdb: Db, orderId: number) {
  const activeAddOns = await queryRows<{ id: number; kind: 'parking' | 'meal' | 'shuttle'; name_en: string; name_ja: string; name_vi: string; quantity: number; unit_minor: number }>(tdb, sql`
    SELECT oa.id, a.kind, a.name_en, a.name_ja, a.name_vi, oa.quantity, oa.unit_minor
    FROM order_add_ons oa JOIN race_day_add_ons rdao ON rdao.id = oa.race_day_add_on_id
    JOIN add_ons a ON a.id = rdao.add_on_id
    WHERE oa.order_id = ${orderId} AND oa.cancelled_at IS NULL ORDER BY oa.id
  `);
  const now = new Date((await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`))[0]!.now);
  return { activeAddOns, now };
}

async function lockOrderTicketsAndResale(tdb: Db, orderId: number, ticketCode: string) {
  const seatIds = await queryRows<{ seat_id: number }>(tdb, sql`SELECT seat_id FROM order_items WHERE order_id = ${orderId} ORDER BY seat_id`);
  if (seatIds.length > 0) {
    const sList = sql.join(seatIds.map((s) => sql`${Number(s.seat_id)}::int`), sql`, `);
    await tdb.execute(sql`SELECT id FROM seats WHERE id IN (${sList}) ORDER BY id FOR NO KEY UPDATE`);
  }
  await tdb.execute(sql`SELECT 1 FROM seat_claims WHERE order_id = ${orderId} AND state = 'sold' ORDER BY race_day_id, seat_id FOR UPDATE`);
  const allTickets = await queryRows<{ id: number; code: string; seat_id: number; stand_id: number; holder_id: string | null; status: 'valid' | 'used' | 'cancelled'; price_minor: number; stand_code: 'bend' | 'main' | 'finish' | 'standing'; stand_kind: 'reserved' | 'general'; row: string; number: number }>(
    tdb, sql`SELECT t.id, t.code, t.seat_id, oi.stand_id, t.holder_id, t.status, oi.price_minor, st.code AS stand_code, st.kind AS stand_kind, s.row, s.number FROM tickets t JOIN order_items oi ON oi.id = t.order_item_id JOIN stands st ON st.id = oi.stand_id JOIN seats s ON s.id = t.seat_id WHERE t.order_id = ${orderId} ORDER BY t.id FOR UPDATE OF t`,
  );
  const target = allTickets.find((t) => t.code === ticketCode);
  if (!target) throw new CancelRollback('NOT_FOUND');
  const pendingTransfers = await queryRows<{ id: number; expires_at: Date | string }>(
    tdb, sql`SELECT id, expires_at FROM ticket_transfers WHERE ticket_id = ${Number(target.id)} AND status = 'pending' ORDER BY id FOR UPDATE`,
  );
  // Step 13: resale_listings for ALL order tickets (FOR SHARE)
  const allTicketIds = allTickets.map((t) => Number(t.id));
  const activeResaleRows = await queryRows<{ ticket_id: number }>(
    tdb, sql`SELECT ticket_id FROM resale_listings WHERE ticket_id = ANY(${sql.param(allTicketIds)}::int[]) AND status IN ('listed', 'held') ORDER BY id ASC FOR SHARE`,
  );
  return { allTickets, target, pendingTransfers, activeResaleTicketSet: new Set(activeResaleRows.map((r) => Number(r.ticket_id))) };
}

export async function lockTicketCancelContext(tdb: Db, ticketCode: string, userId: string): Promise<TicketCancelContext> {
  const ref = (await queryRows<{ ticket_id: number; order_id: number; race_day_id: number }>(tdb, sql`
    SELECT t.id AS ticket_id, t.order_id, t.race_day_id FROM tickets t JOIN orders o ON o.id = t.order_id
    WHERE t.code = ${ticketCode} AND o.user_id = ${userId}
  `))[0];
  if (!ref) throw new CancelRollback('NOT_FOUND');

  // Canonical lock order: 1. race_days -> 5. users -> 6. orders -> 7. payments -> 9. seats -> 10. seat_claims -> 11. tickets -> 12. ticket_transfers -> 13. resale_listings
  const day = (await queryRows<{ status: RaceDayStatus; on_date: string; direction: TrackDirection; first_race_at: Date | string; refund_policy: RefundPolicy; venue_name_en: string; venue_name_ja: string | null }>(
    tdb, sql`SELECT rd.status, rd.on_date, v.direction, rd.first_race_at, rd.refund_policy, v.name_en AS venue_name_en, v.name_ja AS venue_name_ja FROM race_days rd JOIN venues v ON v.id = rd.venue_id WHERE rd.id = ${ref.race_day_id} FOR SHARE OF rd`,
  ))[0]!;
  await tdb.execute(sql`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`);
  const order = (await queryRows<{ id: number; user_id: string | null; package_id: number | null; currency: 'USD' | 'JPY'; total_minor: number; is_demo: boolean }>(
    tdb, sql`SELECT id, user_id, package_id, currency, total_minor, is_demo FROM orders WHERE id = ${ref.order_id} FOR UPDATE`,
  ))[0];
  if (!order || order.user_id !== userId) throw new CancelRollback('NOT_FOUND');
  if (order.package_id !== null) throw new CancelRollback('BUNDLE_MUST_CANCEL_WHOLE');
  const settling = await selectSettlingPayment(tdb, { id: Number(order.id), currency: order.currency, totalMinor: Number(order.total_minor) });
  if (!settling) throw new CancelRollback('NOT_FOUND');
  const { allTickets, target, pendingTransfers, activeResaleTicketSet } = await lockOrderTicketsAndResale(tdb, Number(order.id), ticketCode);
  const meta = await loadCancelMetadata(tdb, Number(order.id));
  const activePendingTransferId = await resolvePendingTransfersOnCancelTx(tdb, Number(target.id), meta.now, pendingTransfers);
  const venueName: LocalizedText = { en: day.venue_name_en, ja: day.venue_name_ja ?? day.venue_name_en, vi: day.venue_name_en };
  const raceName = await loadPrimaryRaceName(tdb, Number(ref.race_day_id), venueName);
  return {
    raceDayId: Number(ref.race_day_id), raceDayStatus: day.status, onDate: day.on_date, direction: day.direction, firstRaceAt: new Date(day.first_race_at), policy: day.refund_policy,
    venueName, raceName, orderId: Number(order.id), orderIsDemo: order.is_demo === true, currency: order.currency,
    targetTicket: {
      id: Number(target.id), code: target.code, seatId: Number(target.seat_id), standId: Number(target.stand_id), status: target.status,
      holderId: target.holder_id, priceMinor: Number(target.price_minor), standCode: target.stand_code, standKind: target.stand_kind, row: target.row, number: Number(target.number),
    },
    activePendingTransferId,
    isTargetOnResale: activeResaleTicketSet.has(Number(target.id)),
    otherActiveCount: allTickets.filter((t) => t.id !== target.id && t.status !== 'cancelled').length,
    otherActiveNonListedCount: allTickets.filter((t) => t.id !== target.id && t.status !== 'cancelled' && !activeResaleTicketSet.has(Number(t.id))).length,
    activeAddOns: meta.activeAddOns.map((a) => ({ id: Number(a.id), kind: a.kind, nameEn: a.name_en, nameJa: a.name_ja, nameVi: a.name_vi, quantity: Number(a.quantity), unitMinor: Number(a.unit_minor) })),
    succeededPaymentId: settling.id, collectedMinor: settling.amountMinor, alreadyRefundedMinor: settling.refundedMinor, now: meta.now,
  };
}

export function buildCancellationQuote(ctx: TicketCancelContext) {
  const cancelAddOns = ctx.otherActiveCount === 0 && ctx.activeAddOns.length > 0;
  const ticketQuote = quoteRefund({ paidMinor: ctx.targetTicket.priceMinor, firstRaceAt: ctx.firstRaceAt, now: ctx.now, policy: ctx.policy });
  if (!ticketQuote.allowed) throw new CancelRollback('TOO_LATE');
  const lines: InvoiceLine[] = [];
  if (ticketQuote.amountMinor > 0) {
    lines.push({
      kind: 'ticket', raceName: ctx.raceName, venueName: ctx.venueName, standName: standDisplayName(ctx.targetTicket.standCode, ctx.direction),
      raceDate: ctx.onDate, seatLabels: ctx.targetTicket.standKind === 'reserved' ? [`${ctx.targetTicket.row}${ctx.targetTicket.number}`] : [],
      unitMinor: -ticketQuote.amountMinor, quantity: 1, totalMinor: -ticketQuote.amountMinor,
    });
  }
  let totalRefund = ticketQuote.amountMinor;
  if (cancelAddOns) {
    for (const ao of ctx.activeAddOns) {
      const q = quoteRefund({ paidMinor: ao.unitMinor * ao.quantity, firstRaceAt: ctx.firstRaceAt, now: ctx.now, policy: ctx.policy });
      if (!q.allowed) throw new CancelRollback('TOO_LATE');
      totalRefund += q.amountMinor;
      if (q.amountMinor > 0) {
        lines.push({
          kind: 'add_on', addOnKind: ao.kind, name: { en: ao.nameEn, ja: ao.nameJa, vi: ao.nameVi },
          venueName: ctx.venueName, raceDate: ctx.onDate, unitMinor: -q.amountMinor, quantity: 1, totalMinor: -q.amountMinor,
        });
      }
    }
  }
  return { totalRefund, bps: ticketQuote.bps, cancelAddOns, lines };
}
