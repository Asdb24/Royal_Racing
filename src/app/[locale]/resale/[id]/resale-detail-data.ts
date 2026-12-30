import { sql } from 'drizzle-orm';
import { db, queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import { isDemoMode } from '@/env';
import type { TrackDirection } from '@/lib/stand-names';
import { countUserDayTickets, getLimits, type Currency, type StandCode, type StandKind } from '@/modules/booking';
import { isDemoResetInProgress } from '@/modules/demo';
import type { Viewer } from '@/modules/identity';
import { loadPrimaryRaceNames } from '@/modules/invoicing';
import type { ResaleListingStatus } from '@/modules/resale';
import type { RefundPolicy } from '@/modules/tickets';
import { resolveResaleBlockReason, type ResaleBlockReason } from '@/ui/resale/market-format';

export interface ResaleDetailViewData {
  id: number;
  raceDayId: number;
  raceDaySlug: string;
  onDate: string;
  firstRaceAtIso: string;
  salesCloseAtIso: string;
  venueNameEn: string;
  venueNameJa: string | null;
  venueTimezone: string;
  venueDirection: TrackDirection;
  raceNameEn: string;
  raceNameJa: string | null;
  standCode: StandCode;
  standKind: StandKind;
  seatLabel: string | null;
  originalPriceMinor: number;
  askPriceMinor: number;
  currency: Currency;
  status: ResaleListingStatus;
  holdExpiresAtIso: string | null;
  refundPolicy: RefundPolicy;
  holdMinutes: number;
  salesCloseMinutes: number;
  ticketsPerDay: number;
  nowIso: string;
  blockReason: ResaleBlockReason;
  viewerHeldOrder: { code: string; expiresAtIso: string } | null;
  viewerIsDemo: boolean;
  listingIsDemo: boolean;
}

interface RawDetailRow {
  id: number;
  race_day_id: number;
  race_day_slug: string;
  race_day_status: string;
  on_date: string;
  first_race_at: Date | string;
  refund_policy: RefundPolicy;
  venue_name_en: string;
  venue_name_ja: string | null;
  venue_timezone: string;
  venue_direction: TrackDirection;
  stand_code: StandCode;
  stand_kind: StandKind;
  seat_row: string;
  seat_number: number;
  original_price_minor: number;
  ask_price_minor: number;
  currency: Currency;
  status: ResaleListingStatus;
  seller_user_id: string | null;
  held_by_order_id: number | null;
  hold_expires_at: Date | string | null;
  is_demo: boolean;
  ticket_status: string;
  now: Date | string;
}

function parseListingId(rawId: string): number | null {
  if (!/^[1-9]\d{0,9}$/.test(rawId)) return null;
  const n = Number(rawId);
  return isPgId(n) ? n : null;
}

async function queryDetailRow(database: Db, id: number): Promise<RawDetailRow | null> {
  const [row] = await queryRows<RawDetailRow>(
    database,
    sql`
      SELECT rl.id, rl.race_day_id, rd.slug AS race_day_slug, rd.status AS race_day_status,
        rd.on_date::text AS on_date, rd.first_race_at, rd.refund_policy,
        v.name_en AS venue_name_en, v.name_ja AS venue_name_ja,
        v.timezone AS venue_timezone, v.direction AS venue_direction,
        st.code AS stand_code, st.kind AS stand_kind, s.row AS seat_row, s.number AS seat_number,
        rl.original_price_minor, rl.ask_price_minor, rl.currency, rl.status,
        rl.seller_user_id, rl.held_by_order_id, rl.hold_expires_at, rl.is_demo,
        t.status AS ticket_status, clock_timestamp() AS now
      FROM resale_listings rl
      JOIN race_days rd ON rd.id = rl.race_day_id
      JOIN venues v ON v.id = rd.venue_id
      JOIN stands st ON st.id = rl.stand_id
      JOIN seats s ON s.id = rl.seat_id
      JOIN tickets t ON t.id = rl.ticket_id
      WHERE rl.id = ${id}
    `,
  );
  return row ?? null;
}

function isHiddenListing(row: RawDetailRow, viewer: Viewer | null): boolean {
  const viewerIsDemo = viewer?.isDemo === true;
  if (Boolean(row.is_demo) && !viewerIsDemo) return true;
  if (row.status === 'withdrawn' || row.status === 'cancelled_by_system') return true;
  if (row.ticket_status !== 'valid' && row.status !== 'sold') return true;
  if (viewerIsDemo && !row.is_demo && row.status !== 'listed' && row.status !== 'held') return true;
  return false;
}

async function loadViewerHeldOrder(
  database: Db,
  row: RawDetailRow,
  viewer: Viewer | null,
  now: Date,
): Promise<{ code: string; expiresAtIso: string } | null> {
  if (!viewer || row.status !== 'held' || !row.held_by_order_id || !row.hold_expires_at) return null;
  if (new Date(row.hold_expires_at).getTime() <= now.getTime()) return null;
  const [ord] = await queryRows<{ code: string; expires_at: Date | string }>(
    database,
    sql`
      SELECT code, expires_at FROM orders
      WHERE id = ${Number(row.held_by_order_id)}
        AND user_id = ${viewer.id}
        AND status = 'pending'
        AND expires_at > ${now.toISOString()}::timestamptz
    `,
  );
  return ord ? { code: ord.code, expiresAtIso: new Date(ord.expires_at).toISOString() } : null;
}

export async function loadResaleDetailPageData(
  rawId: string,
  viewer: Viewer | null,
): Promise<ResaleDetailViewData | null> {
  const id = parseListingId(rawId);
  if (id === null) return null;
  const database = db();
  const row = await queryDetailRow(database, id);
  if (!row || isHiddenListing(row, viewer)) return null;

  const now = new Date(row.now);
  const firstRaceAt = new Date(row.first_race_at);
  const [limits, raceNames, viewerHeldOrder, demoResetInProgress] = await Promise.all([
    getLimits(database),
    loadPrimaryRaceNames(database, [Number(row.race_day_id)]),
    loadViewerHeldOrder(database, row, viewer, now),
    isDemoMode() && viewer?.isDemo === true ? isDemoResetInProgress(database) : Promise.resolve(false),
  ]);

  const salesCloseAt = new Date(firstRaceAt.getTime() - limits.salesCloseMinutes * 60_000);
  const salesOpen = row.race_day_status === 'on_sale' && salesCloseAt.getTime() > now.getTime() && row.status !== 'expired';
  const isOwnListing = Boolean(viewer && row.seller_user_id === viewer.id);
  const atDailyLimit =
    viewer !== null && viewer.emailVerified && !isOwnListing && viewerHeldOrder === null
      ? (await countUserDayTickets(database, viewer.id, Number(row.race_day_id), now)) >= limits.ticketsPerDay
      : false;
  const holdExpiresAtIso = row.hold_expires_at ? new Date(row.hold_expires_at).toISOString() : null;
  const blockReason = resolveResaleBlockReason({
    status: row.status,
    holdExpiresAtIso,
    nowIso: now.toISOString(),
    salesOpen,
    viewerSignedIn: viewer !== null,
    viewerEmailVerified: viewer?.emailVerified === true,
    viewerIsDemo: viewer?.isDemo === true,
    listingIsDemo: Boolean(row.is_demo),
    demoResetInProgress,
    isOwnListing,
    viewerHoldingThis: viewerHeldOrder !== null,
    atDailyLimit,
  });

  const primary = raceNames.get(Number(row.race_day_id));
  return {
    id: Number(row.id), raceDayId: Number(row.race_day_id), raceDaySlug: row.race_day_slug,
    onDate: row.on_date, firstRaceAtIso: firstRaceAt.toISOString(), salesCloseAtIso: salesCloseAt.toISOString(),
    venueNameEn: row.venue_name_en, venueNameJa: row.venue_name_ja,
    venueTimezone: row.venue_timezone, venueDirection: row.venue_direction,
    raceNameEn: primary?.nameEn ?? row.venue_name_en, raceNameJa: primary?.nameJa ?? row.venue_name_ja,
    standCode: row.stand_code, standKind: row.stand_kind,
    seatLabel: row.stand_kind === 'reserved' ? `${row.seat_row}${Number(row.seat_number)}` : null,
    originalPriceMinor: Number(row.original_price_minor), askPriceMinor: Number(row.ask_price_minor),
    currency: row.currency, status: row.status, holdExpiresAtIso,
    refundPolicy: row.refund_policy, holdMinutes: limits.holdMinutes,
    salesCloseMinutes: limits.salesCloseMinutes, ticketsPerDay: limits.ticketsPerDay,
    nowIso: now.toISOString(), blockReason, viewerHeldOrder,
    viewerIsDemo: viewer?.isDemo === true, listingIsDemo: Boolean(row.is_demo),
  };
}
