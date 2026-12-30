import { eq, sql } from 'drizzle-orm';
import QRCode from 'qrcode';
import { db, queryRows } from '@/db/client';
import { raceDays, tickets, venues } from '@/db/schema';
import { env } from '@/env';
import { loadPrimaryRaceNames, toLocalizedRaceName } from '@/modules/invoicing';
import { getOrderView, type OrderView } from '@/modules/payments';
import {
  listOutgoingTransfers,
  signTicket,
  type OutgoingTransferItem,
} from '@/modules/tickets';

export type ActiveResaleStatus = 'listed' | 'held';

export interface OrderItemTransferInfo {
  ticketId: number;
  canTransfer: boolean;
  pendingTransfer: { id: number; toEmailMasked: string; expiresAt: Date } | null;
  acceptedTransfer: { toEmailMasked: string; recipientDeleted: boolean } | null;
  resaleStatus: ActiveResaleStatus | null;
}

export interface OrderPageData {
  order: OrderView;
  raceNameEn: string;
  raceNameJa: string | null;
  raceNamesByDay?: Record<number, { en: string; ja: string | null }>;
  venueSlug: string;
  venueSurface: readonly ('turf' | 'dirt' | 'synthetic' | 'jump')[];
  venueDirection: 'left' | 'right' | 'straight';
  ticketQrUrls: Record<string, string>;
  hasDeclinedLatest: boolean;
  isLateOrMismatchRefund: boolean;
  ticketTransfersByItemId: Record<number, OrderItemTransferInfo>;
}

async function loadPendingTransferTicketIds(
  database: ReturnType<typeof db>,
  ticketIds: readonly number[],
): Promise<Set<number>> {
  const pendingSet = new Set<number>();
  if (ticketIds.length === 0) return pendingSet;
  const idList = sql.join(ticketIds.map((id) => sql`${id}::int`), sql`, `);
  const pendingRows = await queryRows<{ ticket_id: number }>(
    database,
    sql`SELECT ticket_id FROM ticket_transfers WHERE ticket_id IN (${idList}) AND status = 'pending' AND expires_at > clock_timestamp()`,
  );
  for (const r of pendingRows) pendingSet.add(Number(r.ticket_id));
  return pendingSet;
}

async function loadActiveResaleByTicket(
  database: ReturnType<typeof db>,
  ticketIds: readonly number[],
): Promise<Map<number, ActiveResaleStatus>> {
  if (ticketIds.length === 0) return new Map();
  const rows = await queryRows<{ ticket_id: number; status: ActiveResaleStatus }>(
    database,
    sql`SELECT ticket_id, status FROM resale_listings WHERE ticket_id = ANY(${sql.param([...ticketIds])}::int[]) AND status IN ('listed', 'held')`,
  );
  return new Map(rows.map((r) => [Number(r.ticket_id), r.status]));
}

async function buildTicketQrUrls(
  database: ReturnType<typeof db>,
  userId: string,
  ticketRows: ReadonlyArray<{ id: number; code: string; status: string; qrVersion: number; holderId: string | null }>,
  activeResale: ReadonlyMap<number, ActiveResaleStatus>,
): Promise<Record<string, string>> {
  const ownValidTickets = ticketRows.filter((t) => t.status === 'valid' && t.holderId === userId);
  const pendingIds = await loadPendingTransferTicketIds(database, ownValidTickets.map((t) => t.id));
  const secret = env().TICKET_SECRET;
  const ticketQrUrls: Record<string, string> = {};
  await Promise.all(
    ownValidTickets
      .filter((t) => !pendingIds.has(t.id) && !activeResale.has(t.id))
      .map(async (t) => {
        const payload = signTicket({ code: t.code, qrVersion: t.qrVersion }, secret);
        ticketQrUrls[t.code] = await QRCode.toDataURL(payload, {
          errorCorrectionLevel: 'M',
          margin: 4,
          width: 240,
          color: { dark: '#000000', light: '#FFFFFF' },
        });
      }),
  );
  return ticketQrUrls;
}

function buildTransferMap(
  order: OrderView,
  userId: string,
  ticketRows: ReadonlyArray<{ id: number; orderItemId: number; status: string; holderId: string | null }>,
  outgoing: readonly OutgoingTransferItem[],
  activeResale: ReadonlyMap<number, ActiveResaleStatus>,
  raceDayStatus: string,
  nowMs: number,
): Record<number, OrderItemTransferInfo> {
  const byTicket = new Map<number, OutgoingTransferItem[]>();
  for (const entry of outgoing) {
    const bucket = byTicket.get(entry.ticketId) ?? [];
    bucket.push(entry);
    byTicket.set(entry.ticketId, bucket);
  }
  // A bundle stays in one pair of hands: its tickets are cancelled together, never sent one by one.
  const canSend =
    order.packageId === null &&
    raceDayStatus !== 'cancelled' &&
    raceDayStatus !== 'finished' &&
    order.raceDay.firstRaceAt.getTime() > nowMs;
  const result: Record<number, OrderItemTransferInfo> = {};
  for (const row of ticketRows) {
    const list = byTicket.get(row.id) ?? [];
    const pending = list.find((e) => e.effectiveStatus === 'pending') ?? null;
    const accepted =
      list.find((e) => e.status === 'accepted' || e.recipientDeleted) ?? null;
    const isOwnValid = row.status === 'valid' && row.holderId === userId;
    result[row.orderItemId] = {
      ticketId: row.id,
      canTransfer: isOwnValid && pending === null && !activeResale.has(row.id) && canSend,
      pendingTransfer: pending
        ? { id: pending.id, toEmailMasked: pending.toEmailMasked, expiresAt: pending.expiresAt }
        : null,
      acceptedTransfer:
        row.holderId !== userId && accepted
          ? { toEmailMasked: accepted.toEmailMasked, recipientDeleted: accepted.recipientDeleted }
          : null,
      resaleStatus: activeResale.get(row.id) ?? null,
    };
  }
  return result;
}

function orderDayIds(order: OrderView): number[] {
  return [...new Set([order.raceDay.id, ...order.items.map((i) => i.raceDayId)])];
}

function buildRaceNamesByDay(
  order: OrderView,
  raceNames: Awaited<ReturnType<typeof loadPrimaryRaceNames>>,
): Record<number, { en: string; ja: string | null }> {
  const { venueNameEn, venueNameJa } = order.raceDay;
  const fallbackVenue = { en: venueNameEn, ja: venueNameJa ?? venueNameEn, vi: venueNameEn };
  const byDay: Record<number, { en: string; ja: string | null }> = {};
  for (const dayId of orderDayIds(order)) {
    const name = toLocalizedRaceName(raceNames.get(dayId), fallbackVenue);
    byDay[dayId] = { en: name.en, ja: name.ja === name.en || name.ja === venueNameJa ? null : name.ja };
  }
  return byDay;
}

async function loadOrderPageQueries(
  database: ReturnType<typeof db>,
  order: OrderView,
  userId: string,
) {
  return Promise.all([
    loadPrimaryRaceNames(database, orderDayIds(order)),
    database
      .select({
        slug: venues.slug,
        surface: venues.surface,
        direction: venues.direction,
        raceDayStatus: raceDays.status,
      })
      .from(venues)
      .innerJoin(raceDays, eq(raceDays.venueId, venues.id))
      .where(eq(raceDays.id, order.raceDay.id)),
    database
      .select({
        id: tickets.id,
        orderItemId: tickets.orderItemId,
        code: tickets.code,
        status: tickets.status,
        qrVersion: tickets.qrVersion,
        holderId: tickets.holderId,
      })
      .from(tickets)
      .where(eq(tickets.orderId, order.id)),
    listOutgoingTransfers(database, userId),
  ]);
}

export async function loadOrderPageData(
  userId: string,
  code: string,
): Promise<OrderPageData | null> {
  const database = db();
  const order = await getOrderView(database, { userId, code });
  if (!order) return null;

  const [raceNames, venueRows, ticketRows, outgoing] = await loadOrderPageQueries(
    database,
    order,
    userId,
  );
  const activeResale = await loadActiveResaleByTicket(database, ticketRows.map((t) => t.id));
  const ticketQrUrls = await buildTicketQrUrls(database, userId, ticketRows, activeResale);
  const venue = venueRows[0];
  const raceNamesByDay = buildRaceNamesByDay(order, raceNames);
  const primaryRace = raceNamesByDay[order.raceDay.id]!;
  return {
    order,
    raceNameEn: primaryRace.en,
    raceNameJa: primaryRace.ja,
    raceNamesByDay,
    venueSlug: venue?.slug ?? '',
    venueSurface: venue?.surface ?? ['dirt'],
    venueDirection: venue?.direction ?? 'left',
    ticketQrUrls,
    hasDeclinedLatest: order.payments[0]?.status === 'declined',
    isLateOrMismatchRefund: order.refunds.some(
      (r) => r.reason === 'late_payment' || r.reason === 'amount_mismatch',
    ),
    ticketTransfersByItemId: buildTransferMap(
      order,
      userId,
      ticketRows,
      outgoing,
      activeResale,
      venue?.raceDayStatus ?? 'on_sale',
      Date.now(),
    ),
  };
}
