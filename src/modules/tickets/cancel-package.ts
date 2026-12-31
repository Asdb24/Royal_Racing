import { and, eq, inArray, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { orderAddOns, orders, refunds, seatClaims, tickets } from '@/db/schema';
import { standDisplayName, type TrackDirection } from '@/lib/stand-names';
import { enqueueAdvanceWaitlistForPairs } from '@/modules/booking';
import { issueAdjustment, loadPrimaryRaceNames, toLocalizedRaceName, type InvoiceLine, type LocalizedText } from '@/modules/invoicing';
import { enqueue } from '@/modules/outbox';
import { selectSettlingPayment } from '@/modules/payments/settling-payment';
import type { RaceDayStatus } from './cancel-context';
import { quoteRefund, type RefundPolicy } from './refund-policy';

export type CancelPackageError =
  | 'NOT_FOUND'
  | 'NOT_A_PACKAGE'
  | 'ALREADY_CANCELLED'
  | 'ALREADY_USED'
  | 'TOO_LATE'
  | 'AMOUNT_CHANGED'
  | 'RACE_DAY_CANCELLED';

export type CancelPackageResult<T, E> = { ok: true; value: T } | { ok: false; error: E };

export interface CancelPackageInput {
  userId: string;
  orderCode: string;
  expectedAmountMinor: number;
}

export interface PackageCancelQuote {
  orderCode: string;
  currency: 'USD' | 'JPY';
  basisRaceDayId: number;
  basisOnDate: string;
  activeTicketCount: number;
  activeAddOnCount: number;
  bps: number;
  refundMinor: number;
}

class PackageCancelRollback extends Error {
  readonly code: CancelPackageError;
  constructor(code: CancelPackageError) { super(code); this.code = code; }
}

interface DayRow { id: number; status: RaceDayStatus; on_date: string; direction: TrackDirection; first_race_at: Date | string; refund_policy: RefundPolicy; venue_name_en: string; venue_name_ja: string | null }
interface TicketRow { id: number; race_day_id: number; seat_id: number; stand_id: number; status: 'valid' | 'used' | 'cancelled'; price_minor: number; stand_code: 'bend' | 'main' | 'finish' | 'standing'; stand_kind: 'reserved' | 'general'; row: string; number: number }
interface AddOnRow { id: number; race_day_id: number; kind: 'parking' | 'meal' | 'shuttle'; name_en: string; name_ja: string; name_vi: string; quantity: number; unit_minor: number }

async function loadPackageOrderContext(tdb: Db, input: { userId: string; orderCode: string }) {
  const [ref] = await queryRows<{ id: number; package_id: number | null }>(
    tdb, sql`SELECT id, package_id FROM orders WHERE code = ${input.orderCode} AND user_id = ${input.userId}`,
  );
  if (!ref) throw new PackageCancelRollback('NOT_FOUND');
  if (ref.package_id === null) throw new PackageCancelRollback('NOT_A_PACKAGE');

  const dayIdsRows = await queryRows<{ race_day_id: number }>(
    tdb, sql`SELECT DISTINCT race_day_id FROM order_items WHERE order_id = ${Number(ref.id)} ORDER BY race_day_id ASC`,
  );
  const dayIds = dayIdsRows.map((r) => Number(r.race_day_id));
  const dList = sql.join(dayIds.map((id) => sql`${id}::int`), sql`, `);
  // Canonical lock order: 1. race_days -> 2. packages -> 5. users -> 6. orders -> 7. payments -> 9. seats -> 10. seat_claims -> 11. tickets
  const days = dayIds.length > 0
    ? await queryRows<DayRow>(tdb, sql`SELECT rd.id, rd.status, rd.on_date, v.direction, rd.first_race_at, rd.refund_policy, v.name_en AS venue_name_en, v.name_ja AS venue_name_ja FROM race_days rd JOIN venues v ON v.id = rd.venue_id WHERE rd.id IN (${dList}) ORDER BY rd.id ASC FOR SHARE OF rd`)
    : [];
  await tdb.execute(sql`SELECT id FROM packages WHERE id = ${Number(ref.package_id)} FOR SHARE`);
  await tdb.execute(sql`SELECT id FROM users WHERE id = ${input.userId} FOR UPDATE`);
  const [order] = await queryRows<{ id: number; user_id: string | null; package_id: number | null; currency: 'USD' | 'JPY'; total_minor: number; tax_rate_bps: number; is_demo: boolean }>(
    tdb, sql`SELECT id, user_id, package_id, currency, total_minor, tax_rate_bps, is_demo FROM orders WHERE id = ${Number(ref.id)} FOR UPDATE`,
  );
  if (!order || order.user_id !== input.userId) throw new PackageCancelRollback('NOT_FOUND');
  if (order.package_id === null) throw new PackageCancelRollback('NOT_A_PACKAGE');
  const settling = await selectSettlingPayment(tdb, { id: Number(order.id), currency: order.currency, totalMinor: Number(order.total_minor) });
  if (!settling) throw new PackageCancelRollback('NOT_FOUND');
  const seatIds = await queryRows<{ seat_id: number }>(tdb, sql`SELECT DISTINCT seat_id FROM order_items WHERE order_id = ${Number(order.id)} ORDER BY seat_id ASC`);
  if (seatIds.length > 0) {
    await tdb.execute(sql`SELECT id FROM seats WHERE id IN (${sql.join(seatIds.map((s) => sql`${Number(s.seat_id)}::int`), sql`, `)}) ORDER BY id ASC FOR NO KEY UPDATE`);
  }
  await tdb.execute(sql`SELECT race_day_id, seat_id FROM seat_claims WHERE order_id = ${Number(order.id)} AND state = 'sold' ORDER BY race_day_id ASC, seat_id ASC FOR UPDATE`);
  const allTickets = await queryRows<TicketRow>(
    tdb, sql`SELECT t.id, t.race_day_id, t.seat_id, oi.stand_id, t.status, oi.price_minor, st.code AS stand_code, st.kind AS stand_kind, s.row, s.number FROM tickets t JOIN order_items oi ON oi.id = t.order_item_id JOIN stands st ON st.id = oi.stand_id JOIN seats s ON s.id = t.seat_id WHERE t.order_id = ${Number(order.id)} ORDER BY t.id ASC FOR UPDATE OF t`,
  );
  const addOns = await queryRows<AddOnRow>(
    tdb, sql`SELECT oa.id, rdao.race_day_id, a.kind, a.name_en, a.name_ja, a.name_vi, oa.quantity, oa.unit_minor FROM order_add_ons oa JOIN race_day_add_ons rdao ON rdao.id = oa.race_day_add_on_id JOIN add_ons a ON a.id = rdao.add_on_id WHERE oa.order_id = ${Number(order.id)} AND oa.cancelled_at IS NULL ORDER BY oa.id ASC`,
  );
  const [clk] = await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`);
  return { order, settling, days, allTickets, addOns, now: new Date(clk!.now) };
}

function pickBasisDayAndQuote(
  days: readonly DayRow[],
  activeTickets: readonly TicketRow[],
  activeAddOns: readonly AddOnRow[],
  now: Date,
  raceNames: ReadonlyMap<number, { nameEn: string; nameJa: string | null }>,
) {
  if (activeTickets.length === 0) throw new PackageCancelRollback('ALREADY_CANCELLED');
  if (activeTickets.some((t) => t.status === 'used')) throw new PackageCancelRollback('ALREADY_USED');
  const activeDayIds = new Set([...activeTickets.map((t) => Number(t.race_day_id)), ...activeAddOns.map((a) => Number(a.race_day_id))]);
  const dayById = new Map(days.map((d) => [Number(d.id), d]));
  const activeDays = [...activeDayIds].map((id) => dayById.get(id)).filter((d): d is DayRow => Boolean(d));
  if (activeDays.some((d) => d.status === 'cancelled')) throw new PackageCancelRollback('RACE_DAY_CANCELLED');
  const earliest = [...activeDays].sort((a, b) => new Date(a.first_race_at).getTime() - new Date(b.first_race_at).getTime() || Number(a.id) - Number(b.id))[0];
  if (!earliest || earliest.status === 'finished') throw new PackageCancelRollback('TOO_LATE');

  const basisFirstRaceAt = new Date(earliest.first_race_at);
  const lines: InvoiceLine[] = [];
  let totalRefund = 0;
  let bps = 0;
  for (const t of activeTickets) {
    const q = quoteRefund({ paidMinor: Number(t.price_minor), firstRaceAt: basisFirstRaceAt, now, policy: earliest.refund_policy });
    if (!q.allowed) throw new PackageCancelRollback('TOO_LATE');
    bps = q.bps;
    totalRefund += q.amountMinor;
    if (q.amountMinor > 0) {
      const d = dayById.get(Number(t.race_day_id))!;
      const venueName: LocalizedText = { en: d.venue_name_en, ja: d.venue_name_ja ?? d.venue_name_en, vi: d.venue_name_en };
      lines.push({
        kind: 'ticket', raceName: toLocalizedRaceName(raceNames.get(Number(t.race_day_id)), venueName),
        venueName, standName: standDisplayName(t.stand_code, d.direction), raceDate: d.on_date,
        seatLabels: t.stand_kind === 'reserved' ? [`${t.row}${Number(t.number)}`] : [],
        unitMinor: -q.amountMinor, quantity: 1, totalMinor: -q.amountMinor,
      });
    }
  }
  for (const ao of activeAddOns) {
    const q = quoteRefund({ paidMinor: Number(ao.unit_minor) * Number(ao.quantity), firstRaceAt: basisFirstRaceAt, now, policy: earliest.refund_policy });
    if (!q.allowed) throw new PackageCancelRollback('TOO_LATE');
    totalRefund += q.amountMinor;
    if (q.amountMinor > 0) {
      const d = dayById.get(Number(ao.race_day_id))!;
      const venueName: LocalizedText = { en: d.venue_name_en, ja: d.venue_name_ja ?? d.venue_name_en, vi: d.venue_name_en };
      lines.push({
        kind: 'add_on', addOnKind: ao.kind, name: { en: ao.name_en, ja: ao.name_ja, vi: ao.name_vi },
        venueName, raceDate: d.on_date, unitMinor: -q.amountMinor, quantity: 1, totalMinor: -q.amountMinor,
      });
    }
  }
  return { earliest, bps, totalRefund, lines };
}

async function releaseTickets(
  tdb: Db,
  order: { id: number; is_demo: boolean },
  activeTickets: readonly TicketRow[],
  now: Date,
): Promise<void> {
  const orderId = Number(order.id);
  await tdb.update(tickets).set({ status: 'cancelled', cancelledAt: now }).where(inArray(tickets.id, activeTickets.map((t) => Number(t.id))));
  await tdb.delete(seatClaims).where(and(eq(seatClaims.orderId, orderId), eq(seatClaims.state, 'sold')));
  await enqueueAdvanceWaitlistForPairs(
    tdb,
    activeTickets.map((t) => ({ raceDayId: Number(t.race_day_id), standId: Number(t.stand_id) })),
    { reason: 'package_cancel', refId: orderId, isDemo: order.is_demo === true },
  );
}

export async function cancelPackageOrder(
  db: Db,
  input: CancelPackageInput,
): Promise<CancelPackageResult<{ refundMinor: number; cancelledTicketCount: number }, CancelPackageError>> {
  try {
    const value = await db.transaction(async (tx) => {
      const tdb = tx as unknown as Db;
      const ctx = await loadPackageOrderContext(tdb, input);
      const activeTickets = ctx.allTickets.filter((t) => t.status !== 'cancelled');
      const raceNames = await loadPrimaryRaceNames(tdb, ctx.days.map((d) => Number(d.id)));
      const { totalRefund, lines } = pickBasisDayAndQuote(ctx.days, activeTickets, ctx.addOns, ctx.now, raceNames);
      if (totalRefund !== input.expectedAmountMinor) throw new PackageCancelRollback('AMOUNT_CHANGED');
      if (ctx.settling.refundedMinor + totalRefund > ctx.settling.amountMinor) throw new PackageCancelRollback('AMOUNT_CHANGED');

      const orderId = Number(ctx.order.id);
      const activeTicketIds = activeTickets.map((t) => Number(t.id));
      await releaseTickets(tdb, ctx.order, activeTickets, ctx.now);
      if (ctx.addOns.length > 0) {
        await tdb.update(orderAddOns).set({ cancelledAt: ctx.now }).where(inArray(orderAddOns.id, ctx.addOns.map((a) => Number(a.id))));
      }
      let adjustmentId: number | undefined;
      if (totalRefund > 0) {
        await tdb.update(orders).set({ status: 'refunded' }).where(eq(orders.id, orderId));
        const key = `package_cancel:${orderId}:v${activeTicketIds.length}`;
        const [refRow] = await tdb.insert(refunds).values({
          paymentId: ctx.settling.id, orderId, amountMinor: totalRefund, reason: 'customer', key, status: 'queued', attempt: 1,
        }).returning({ id: refunds.id });
        const refundId = refRow!.id;
        const reasonText: LocalizedText = {
          en: 'Bundle cancelled by customer.',
          ja: 'お客様によるセット券一括キャンセル。',
          vi: 'Khách hàng huỷ cả gói.',
        };
        const adjustment = await issueAdjustment(tdb, refundId, {
          reason: reasonText, lines, amountMinor: totalRefund, paymentStatus: 'refunded', issuedAt: ctx.now,
        });
        adjustmentId = adjustment.id;
        await enqueue(tdb, { kind: 'send_refund', payload: { refundId, attempt: 1 }, dedupeKey: `send_refund:${refundId}:1` });
      }
      const codeRows = await queryRows<{ code: string }>(tdb, sql`SELECT code FROM tickets WHERE id IN (${sql.join(activeTicketIds.map((id) => sql`${id}::int`), sql`, `)}) ORDER BY id ASC`);
      await enqueue(tdb, {
        kind: 'ticket_cancelled_mail',
        payload: {
          orderId,
          ticketCode: codeRows.map((r) => r.code).join(', '),
          ticketCodes: codeRows.map((r) => r.code),
          refundMinor: totalRefund,
          currency: ctx.order.currency,
          ...(adjustmentId !== undefined ? { adjustmentId } : {}),
        },
        dedupeKey: `ticket_cancelled_mail:pkg:${orderId}:${activeTicketIds.length}`,
      });
      return { refundMinor: totalRefund, cancelledTicketCount: activeTicketIds.length };
    });
    return { ok: true, value };
  } catch (err) {
    if (err instanceof PackageCancelRollback) return { ok: false, error: err.code };
    throw err;
  }
}

export async function quotePackageOrderCancel(
  db: Db,
  input: { userId: string; orderCode: string; now?: Date },
): Promise<CancelPackageResult<PackageCancelQuote, CancelPackageError>> {
  const [order] = await queryRows<{ id: number; package_id: number | null; currency: 'USD' | 'JPY' }>(
    db, sql`SELECT id, package_id, currency FROM orders WHERE code = ${input.orderCode} AND user_id = ${input.userId} LIMIT 1`,
  );
  if (!order) return { ok: false, error: 'NOT_FOUND' };
  if (order.package_id === null) return { ok: false, error: 'NOT_A_PACKAGE' };
  const orderId = Number(order.id);
  const days = await queryRows<DayRow>(db, sql`SELECT DISTINCT rd.id, rd.status, rd.on_date, v.direction, rd.first_race_at, rd.refund_policy, v.name_en AS venue_name_en, v.name_ja AS venue_name_ja FROM order_items oi JOIN race_days rd ON rd.id = oi.race_day_id JOIN venues v ON v.id = rd.venue_id WHERE oi.order_id = ${orderId} ORDER BY rd.id ASC`);
  const allTickets = await queryRows<TicketRow>(db, sql`SELECT t.id, t.race_day_id, t.seat_id, oi.stand_id, t.status, oi.price_minor, st.code AS stand_code, st.kind AS stand_kind, s.row, s.number FROM tickets t JOIN order_items oi ON oi.id = t.order_item_id JOIN stands st ON st.id = oi.stand_id JOIN seats s ON s.id = t.seat_id WHERE t.order_id = ${orderId} ORDER BY t.id ASC`);
  const addOns = await queryRows<AddOnRow>(db, sql`SELECT oa.id, rdao.race_day_id, a.kind, a.name_en, a.name_ja, a.name_vi, oa.quantity, oa.unit_minor FROM order_add_ons oa JOIN race_day_add_ons rdao ON rdao.id = oa.race_day_add_on_id JOIN add_ons a ON a.id = rdao.add_on_id WHERE oa.order_id = ${orderId} AND oa.cancelled_at IS NULL ORDER BY oa.id ASC`);
  const now = input.now ?? new Date((await queryRows<{ now: Date | string }>(db, sql`SELECT clock_timestamp() AS now`))[0]!.now);
  try {
    const activeTickets = allTickets.filter((t) => t.status !== 'cancelled');
    const { earliest, bps, totalRefund } = pickBasisDayAndQuote(days, activeTickets, addOns, now, new Map());
    return { ok: true, value: { orderCode: input.orderCode, currency: order.currency, basisRaceDayId: Number(earliest.id), basisOnDate: earliest.on_date, activeTicketCount: activeTickets.length, activeAddOnCount: addOns.length, bps, refundMinor: totalRefund } };
  } catch (err) {
    if (err instanceof PackageCancelRollback) return { ok: false, error: err.code };
    throw err;
  }
}
