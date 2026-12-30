import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { loadPrimaryRaceNames, type PrimaryRaceName } from '@/modules/invoicing';
import { sumTicketAndAddOnRefund, type RaceDayStatus } from './cancel-context';
import { signTicket } from './qr';
import type { RefundPolicy } from './refund-policy';
import { loadPendingTransferMap } from './transfer-queries';
import { loadActiveResaleMap, loadOrderActiveNonListedTicketCounts, type ActiveResaleSummary } from './resale-status';
import type { PendingTransferSummary } from './transfer-types';

export type TicketRefundQuote =
  | { allowed: true; amountMinor: number; bps: number }
  | {
      allowed: false;
      reason?:
        | 'organiser_full_refund'
        | 'race_day_finished'
        | 'transfer_pending'
        | 'ticket_on_resale'
        | 'last_ticket_with_add_ons'
        | 'not_original_buyer'
        | 'bundle_cancel_whole';
    };

export interface UserTicketItem {
  id: number; code: string; status: 'valid' | 'used' | 'cancelled';
  qrVersion: number; qrPayload: string | null; orderCode: string;
  orderStatus: 'pending' | 'paid' | 'expired' | 'cancelled' | 'partially_refunded' | 'refunded';
  packageId: number | null; packageSlug: string | null;
  packageNameEn: string | null; packageNameJa: string | null; packageNameVi: string | null;
  isPackageOrder?: boolean;
  currency: 'USD' | 'JPY'; priceMinor: number; raceDayId: number; raceDaySlug: string;
  raceDayStatus: RaceDayStatus; onDate: string; firstRaceAt: Date;
  venueNameEn: string; venueNameJa: string | null; venueRegion: string; venueTimezone: string;
  raceNameEn: string; raceNameJa: string | null;
  standCode: 'bend' | 'main' | 'finish' | 'standing'; standKind: 'reserved' | 'general';
  row: string; number: number; seatLabel: string | null;
  usedAt: Date | null; cancelledAt: Date | null;
  isLastValidTicket: boolean; activeAddOnsMinor: number; refundQuote: TicketRefundQuote; invoiceNumbers: string[];
  isOriginalBuyer: boolean;
  transferredFromName: string | null;
  pendingTransfer: PendingTransferSummary | null;
  activeResaleId?: number | null;
  activeResaleStatus?: 'listed' | 'held' | null;
  activeResaleAskMinor?: number | null;
  blocksLastTicketWithAddOns?: boolean;
}

interface RawTicketRow {
  id: number; order_id: number; code: string; status: 'valid' | 'used' | 'cancelled'; qr_version: number;
  order_code: string; order_status: UserTicketItem['orderStatus'];
  package_id: number | null; package_slug: string | null;
  package_name_en: string | null; package_name_ja: string | null; package_name_vi: string | null;
  is_original_buyer: boolean; transferred_from_name: string | null;
  currency: 'USD' | 'JPY'; price_minor: number; race_day_id: number; race_day_slug: string;
  race_day_status: RaceDayStatus; on_date: string; first_race_at: Date | string; refund_policy: RefundPolicy;
  venue_name_en: string; venue_name_ja: string | null; venue_region: string; venue_timezone: string;
  stand_code: UserTicketItem['standCode']; stand_kind: 'reserved' | 'general';
  row: string; number: number; used_at: Date | string | null; cancelled_at: Date | string | null;
  active_in_order: number; active_addon_totals: number[] | null; invoice_numbers: string[] | null;
  db_now: Date | string;
}

function buildTicketRefundQuote(
  r: RawTicketRow,
  isLastValidTicket: boolean,
  lineTotals: readonly number[],
  firstRaceAt: Date,
  now: Date,
  pendingTransfer: PendingTransferSummary | null,
  activeResale: ActiveResaleSummary | null,
  nonListedActiveCount: number,
): TicketRefundQuote {
  if (!r.is_original_buyer) {
    return { allowed: false, reason: 'not_original_buyer' };
  }
  if (r.package_id !== null && r.status === 'valid') {
    return { allowed: false, reason: 'bundle_cancel_whole' };
  }
  if (r.race_day_status === 'cancelled' && r.status !== 'cancelled') {
    return { allowed: false, reason: 'organiser_full_refund' };
  }
  if (r.race_day_status === 'finished' && r.status === 'valid') {
    return { allowed: false, reason: 'race_day_finished' };
  }
  if (r.status === 'valid' && pendingTransfer !== null) {
    return { allowed: false, reason: 'transfer_pending' };
  }
  if (r.status === 'valid' && activeResale !== null) {
    return { allowed: false, reason: 'ticket_on_resale' };
  }
  if (r.status === 'valid' && lineTotals.length > 0 && Number(r.active_in_order) > 1 && nonListedActiveCount <= 1) {
    return { allowed: false, reason: 'last_ticket_with_add_ons' };
  }
  if (r.status === 'valid') {
    return sumTicketAndAddOnRefund({
      ticketPriceMinor: Number(r.price_minor),
      addOnLineTotals: isLastValidTicket ? lineTotals : [],
      firstRaceAt, now, policy: r.refund_policy,
    });
  }
  return { allowed: false };
}

function mapUserTicketRow(
  r: RawTicketRow,
  primaryRace: PrimaryRaceName | undefined,
  pendingTransfer: PendingTransferSummary | null,
  activeResale: ActiveResaleSummary | null,
  nonListedActiveCount: number,
  secret: string,
  overrideNow?: Date,
): UserTicketItem {
  const firstRaceAt = new Date(r.first_race_at);
  const now = overrideNow ?? new Date(r.db_now);
  const isOriginalBuyer = Boolean(r.is_original_buyer);
  const isLastValidTicket = isOriginalBuyer && r.status !== 'cancelled' && Number(r.active_in_order) === 1;
  const lineTotals = isOriginalBuyer ? (r.active_addon_totals ?? []).map(Number) : [];
  const activeAddOnsMinor = lineTotals.reduce((s, v) => s + v, 0);
  const refundQuote = buildTicketRefundQuote(r, isLastValidTicket, lineTotals, firstRaceAt, now, pendingTransfer, activeResale, nonListedActiveCount);
  const showQr = r.status === 'valid' && pendingTransfer === null && activeResale === null;
  const blocksLastTicketWithAddOns = isOriginalBuyer && lineTotals.length > 0 && activeResale === null && nonListedActiveCount <= 1;
  return {
    id: Number(r.id), code: r.code, status: r.status, qrVersion: Number(r.qr_version),
    qrPayload: showQr ? signTicket({ code: r.code, qrVersion: Number(r.qr_version) }, secret) : null,
    orderCode: r.order_code, orderStatus: r.order_status,
    packageId: r.package_id === null ? null : Number(r.package_id),
    packageSlug: r.package_slug,
    packageNameEn: r.package_name_en,
    packageNameJa: r.package_name_ja,
    packageNameVi: r.package_name_vi,
    isPackageOrder: r.package_id !== null,
    currency: r.currency, priceMinor: Number(r.price_minor),
    raceDayId: Number(r.race_day_id), raceDaySlug: r.race_day_slug, raceDayStatus: r.race_day_status,
    onDate: r.on_date, firstRaceAt,
    venueNameEn: r.venue_name_en, venueNameJa: r.venue_name_ja, venueRegion: r.venue_region, venueTimezone: r.venue_timezone,
    raceNameEn: primaryRace?.nameEn ?? r.venue_name_en,
    raceNameJa: primaryRace?.nameJa ?? r.venue_name_ja,
    standCode: r.stand_code, standKind: r.stand_kind, row: r.row, number: Number(r.number),
    seatLabel: r.stand_kind === 'reserved' ? `${r.row}${Number(r.number)}` : null,
    usedAt: r.used_at ? new Date(r.used_at) : null,
    cancelledAt: r.cancelled_at ? new Date(r.cancelled_at) : null,
    isLastValidTicket, activeAddOnsMinor, refundQuote, invoiceNumbers: isOriginalBuyer ? (r.invoice_numbers ?? []) : [],
    isOriginalBuyer,
    transferredFromName: isOriginalBuyer ? null : (r.transferred_from_name ?? null),
    pendingTransfer,
    activeResaleId: activeResale?.id ?? null,
    activeResaleStatus: activeResale?.status ?? null,
    activeResaleAskMinor: activeResale?.askPriceMinor ?? null,
    blocksLastTicketWithAddOns,
  };
}

export async function listTickets(
  db: Db, userId: string, options: { ticketSecret: string; now?: Date },
): Promise<UserTicketItem[]> {
  const rows = await queryRows<RawTicketRow>(db, sql`
    SELECT
      t.id, t.order_id, t.code, t.status, t.qr_version,
      CASE WHEN o.user_id = ${userId} THEN o.code ELSE '' END AS order_code,
      o.status AS order_status,
      o.package_id, p.slug AS package_slug,
      p.name_en AS package_name_en, p.name_ja AS package_name_ja, p.name_vi AS package_name_vi,
      (o.user_id = ${userId}) AS is_original_buyer,
      CASE WHEN o.user_id = ${userId} THEN NULL ELSE buyer.name END AS transferred_from_name,
      o.currency,
      CASE WHEN o.user_id = ${userId} THEN oi.price_minor ELSE 0 END AS price_minor,
      rd.id AS race_day_id, rd.slug AS race_day_slug, rd.status AS race_day_status,
      rd.on_date, rd.first_race_at, rd.refund_policy,
      v.name_en AS venue_name_en, v.name_ja AS venue_name_ja, v.region AS venue_region, v.timezone AS venue_timezone,
      st.code AS stand_code, st.kind AS stand_kind, s.row, s.number, t.used_at, t.cancelled_at,
      CASE WHEN o.user_id = ${userId}
        THEN (SELECT count(*)::int FROM tickets t2 WHERE t2.order_id = o.id AND t2.status <> 'cancelled')
        ELSE 0 END AS active_in_order,
      CASE WHEN o.user_id = ${userId}
        THEN (SELECT array_agg(oa.unit_minor * oa.quantity ORDER BY oa.id) FROM order_add_ons oa WHERE oa.order_id = o.id AND oa.cancelled_at IS NULL)
        ELSE NULL END AS active_addon_totals,
      CASE WHEN o.user_id = ${userId}
        THEN (SELECT array_agg(inv.number ORDER BY inv.id) FROM invoices inv WHERE inv.order_id = o.id)
        ELSE NULL END AS invoice_numbers,
      clock_timestamp() AS db_now
    FROM tickets t
    JOIN orders o ON o.id = t.order_id
    LEFT JOIN packages p ON p.id = o.package_id
    LEFT JOIN users buyer ON buyer.id = o.user_id
    JOIN order_items oi ON oi.id = t.order_item_id
    JOIN race_days rd ON rd.id = t.race_day_id
    JOIN venues v ON v.id = rd.venue_id
    JOIN stands st ON st.id = oi.stand_id
    JOIN seats s ON s.id = t.seat_id
    WHERE t.holder_id = ${userId}
    ORDER BY rd.first_race_at ASC, t.id ASC
  `);
  const effectiveNow = options.now ?? (rows[0] ? new Date(rows[0].db_now) : new Date());
  const ticketIds = rows.map((r) => Number(r.id));
  const [primaryRaces, pendingMap, resaleMap, nonListedCounts] = await Promise.all([
    loadPrimaryRaceNames(db, rows.map((r) => Number(r.race_day_id))),
    loadPendingTransferMap(db, ticketIds, effectiveNow),
    loadActiveResaleMap(db, ticketIds),
    loadOrderActiveNonListedTicketCounts(db, rows.filter((r) => r.is_original_buyer).map((r) => Number(r.order_id))),
  ]);
  return rows.map((r) =>
    mapUserTicketRow(
      r,
      primaryRaces.get(Number(r.race_day_id)),
      pendingMap.get(Number(r.id)) ?? null,
      resaleMap.get(Number(r.id)) ?? null,
      nonListedCounts.get(Number(r.order_id)) ?? 0,
      options.ticketSecret,
      options.now,
    ),
  );
}
