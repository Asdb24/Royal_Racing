import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { loadPrimaryRaceNames, type PrimaryRaceName } from '@/modules/invoicing';
import { sumTicketAndAddOnRefund, type RaceDayStatus } from './cancel-context';
import { signTicket } from './qr';
import type { RefundPolicy } from './refund-policy';

export type TicketRefundQuote =
  | { allowed: true; amountMinor: number; bps: number }
  | { allowed: false; reason?: 'organiser_full_refund' | 'race_day_finished' };

export interface UserTicketItem {
  id: number; code: string; status: 'valid' | 'used' | 'cancelled';
  qrVersion: number; qrPayload: string | null; orderCode: string;
  orderStatus: 'pending' | 'paid' | 'expired' | 'cancelled' | 'partially_refunded' | 'refunded';
  currency: 'USD' | 'JPY'; priceMinor: number; raceDayId: number; raceDaySlug: string;
  raceDayStatus: RaceDayStatus; onDate: string; firstRaceAt: Date;
  venueNameEn: string; venueNameJa: string | null; venueRegion: string; venueTimezone: string;
  raceNameEn: string; raceNameJa: string | null;
  standCode: 'bend' | 'main' | 'finish' | 'standing'; standKind: 'reserved' | 'general';
  row: string; number: number; seatLabel: string | null;
  usedAt: Date | null; cancelledAt: Date | null;
  isLastValidTicket: boolean; activeAddOnsMinor: number; refundQuote: TicketRefundQuote; invoiceNumbers: string[];
}

interface RawTicketRow {
  id: number; code: string; status: 'valid' | 'used' | 'cancelled'; qr_version: number;
  order_code: string; order_status: UserTicketItem['orderStatus'];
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
): TicketRefundQuote {
  if (r.race_day_status === 'cancelled' && r.status !== 'cancelled') {
    return { allowed: false, reason: 'organiser_full_refund' };
  }
  if (r.race_day_status === 'finished' && r.status === 'valid') {
    return { allowed: false, reason: 'race_day_finished' };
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
  secret: string,
  overrideNow?: Date,
): UserTicketItem {
  const firstRaceAt = new Date(r.first_race_at);
  const now = overrideNow ?? new Date(r.db_now);
  const isLastValidTicket = r.status !== 'cancelled' && Number(r.active_in_order) === 1;
  const lineTotals = (r.active_addon_totals ?? []).map(Number);
  const activeAddOnsMinor = lineTotals.reduce((s, v) => s + v, 0);
  const refundQuote = buildTicketRefundQuote(r, isLastValidTicket, lineTotals, firstRaceAt, now);
  return {
    id: Number(r.id), code: r.code, status: r.status, qrVersion: Number(r.qr_version),
    qrPayload: r.status === 'valid' ? signTicket({ code: r.code, qrVersion: Number(r.qr_version) }, secret) : null,
    orderCode: r.order_code, orderStatus: r.order_status, currency: r.currency, priceMinor: Number(r.price_minor),
    raceDayId: Number(r.race_day_id), raceDaySlug: r.race_day_slug, raceDayStatus: r.race_day_status,
    onDate: r.on_date, firstRaceAt,
    venueNameEn: r.venue_name_en, venueNameJa: r.venue_name_ja, venueRegion: r.venue_region, venueTimezone: r.venue_timezone,
    raceNameEn: primaryRace?.nameEn ?? r.venue_name_en,
    raceNameJa: primaryRace?.nameJa ?? r.venue_name_ja,
    standCode: r.stand_code, standKind: r.stand_kind, row: r.row, number: Number(r.number),
    seatLabel: r.stand_kind === 'reserved' ? `${r.row}${Number(r.number)}` : null,
    usedAt: r.used_at ? new Date(r.used_at) : null,
    cancelledAt: r.cancelled_at ? new Date(r.cancelled_at) : null,
    isLastValidTicket, activeAddOnsMinor, refundQuote, invoiceNumbers: r.invoice_numbers ?? [],
  };
}

export async function listTickets(
  db: Db, userId: string, options: { ticketSecret: string; now?: Date },
): Promise<UserTicketItem[]> {
  const rows = await queryRows<RawTicketRow>(db, sql`
    SELECT
      t.id, t.code, t.status, t.qr_version, o.code AS order_code, o.status AS order_status, o.currency,
      oi.price_minor, rd.id AS race_day_id, rd.slug AS race_day_slug, rd.status AS race_day_status,
      rd.on_date, rd.first_race_at, rd.refund_policy,
      v.name_en AS venue_name_en, v.name_ja AS venue_name_ja, v.region AS venue_region, v.timezone AS venue_timezone,
      st.code AS stand_code, st.kind AS stand_kind, s.row, s.number, t.used_at, t.cancelled_at,
      (SELECT count(*)::int FROM tickets t2 WHERE t2.order_id = o.id AND t2.status <> 'cancelled') AS active_in_order,
      (SELECT array_agg(oa.unit_minor * oa.quantity ORDER BY oa.id) FROM order_add_ons oa WHERE oa.order_id = o.id AND oa.cancelled_at IS NULL) AS active_addon_totals,
      (SELECT array_agg(inv.number ORDER BY inv.id) FROM invoices inv WHERE inv.order_id = o.id) AS invoice_numbers,
      clock_timestamp() AS db_now
    FROM tickets t JOIN orders o ON o.id = t.order_id JOIN order_items oi ON oi.id = t.order_item_id
    JOIN race_days rd ON rd.id = t.race_day_id JOIN venues v ON v.id = rd.venue_id
    JOIN stands st ON st.id = oi.stand_id JOIN seats s ON s.id = t.seat_id
    WHERE t.holder_id = ${userId} AND o.user_id = ${userId}
    ORDER BY rd.first_race_at ASC, t.id ASC
  `);
  const primaryRaces = await loadPrimaryRaceNames(db, rows.map((r) => Number(r.race_day_id)));
  return rows.map((r) => mapUserTicketRow(r, primaryRaces.get(Number(r.race_day_id)), options.ticketSecret, options.now));
}
