import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import type { Currency, StandCode } from '@/modules/booking';
import type { StandWaitlistSummary, WaitlistEntryView, WaitlistStatus } from './types';

interface RawWaitlistViewRow {
  id: number;
  race_day_id: number;
  race_day_slug: string;
  on_date: string;
  venue_name_en: string;
  venue_name_ja: string | null;
  venue_direction: 'left' | 'right' | 'straight';
  stand_id: number;
  stand_code: StandCode;
  quantity: number;
  status: WaitlistStatus;
  position: number | null;
  offered_price_minor: number | null;
  currency: Currency;
  offer_expires_at: Date | string | null;
  order_code: string | null;
  is_demo: boolean;
  created_at: Date | string;
  resolved_at: Date | string | null;
}

function mapWaitlistRow(row: RawWaitlistViewRow): WaitlistEntryView {
  return {
    id: Number(row.id),
    raceDayId: Number(row.race_day_id),
    raceDaySlug: row.race_day_slug,
    onDate: String(row.on_date),
    venueNameEn: row.venue_name_en,
    venueNameJa: row.venue_name_ja,
    venueDirection: row.venue_direction,
    standId: Number(row.stand_id),
    standCode: row.stand_code,
    quantity: Number(row.quantity),
    status: row.status,
    position: row.position === null ? null : Number(row.position),
    offeredPriceMinor: row.offered_price_minor === null ? null : Number(row.offered_price_minor),
    currency: row.currency,
    offerExpiresAt: row.offer_expires_at ? new Date(row.offer_expires_at) : null,
    orderCode: row.order_code,
    isDemo: row.is_demo === true,
    createdAt: new Date(row.created_at),
    resolvedAt: row.resolved_at ? new Date(row.resolved_at) : null,
  };
}

export async function listUserWaitlist(db: Db, userId: string): Promise<WaitlistEntryView[]> {
  if (!userId) return [];
  const rows = await queryRows<RawWaitlistViewRow>(
    db,
    sql`
      SELECT
        we.id, we.race_day_id, rd.slug AS race_day_slug, rd.on_date::text AS on_date,
        v.name_en AS venue_name_en, v.name_ja AS venue_name_ja, v.direction AS venue_direction,
        we.stand_id, st.code AS stand_code, we.quantity, we.status,
        CASE WHEN we.status = 'waiting' THEN (
          SELECT count(*)::int FROM waitlist_entries w2
          WHERE w2.race_day_id = we.race_day_id AND w2.stand_id = we.stand_id
            AND w2.status = 'waiting' AND w2.is_demo = we.is_demo AND w2.id <= we.id
        ) ELSE NULL END AS position,
        we.offered_price_minor, we.currency, we.offer_expires_at,
        o.code AS order_code, we.is_demo, we.created_at, we.resolved_at
      FROM waitlist_entries we
      JOIN users u ON u.id = we.user_id
      JOIN race_days rd ON rd.id = we.race_day_id
      JOIN venues v ON v.id = rd.venue_id
      JOIN stands st ON st.id = we.stand_id
      LEFT JOIN orders o ON o.id = we.order_id
      WHERE we.user_id = ${userId}
        AND we.is_demo = u.is_demo
      ORDER BY
        CASE we.status WHEN 'offered' THEN 0 WHEN 'waiting' THEN 1 ELSE 2 END,
        we.created_at DESC,
        we.id DESC
    `,
  );
  return rows.map(mapWaitlistRow);
}

async function loadViewerStandEntry(
  db: Db,
  raceDayId: number,
  standId: number,
  viewerId: string,
  viewerIsDemo: boolean,
): Promise<WaitlistEntryView | null> {
  const entries = await queryRows<RawWaitlistViewRow>(
    db,
    sql`
      SELECT
        we.id, we.race_day_id, rd.slug AS race_day_slug, rd.on_date::text AS on_date,
        v.name_en AS venue_name_en, v.name_ja AS venue_name_ja, v.direction AS venue_direction,
        we.stand_id, st.code AS stand_code, we.quantity, we.status,
        CASE WHEN we.status = 'waiting' THEN (
          SELECT count(*)::int FROM waitlist_entries w2
          WHERE w2.race_day_id = we.race_day_id AND w2.stand_id = we.stand_id
            AND w2.status = 'waiting' AND w2.is_demo = we.is_demo AND w2.id <= we.id
        ) ELSE NULL END AS position,
        we.offered_price_minor, we.currency, we.offer_expires_at,
        o.code AS order_code, we.is_demo, we.created_at, we.resolved_at
      FROM waitlist_entries we
      JOIN race_days rd ON rd.id = we.race_day_id
      JOIN venues v ON v.id = rd.venue_id
      JOIN stands st ON st.id = we.stand_id
      LEFT JOIN orders o ON o.id = we.order_id
      WHERE we.race_day_id = ${raceDayId} AND we.stand_id = ${standId}
        AND we.user_id = ${viewerId} AND we.is_demo = ${viewerIsDemo}
        AND we.status IN ('waiting', 'offered')
      LIMIT 1
    `,
  );
  return entries[0] ? mapWaitlistRow(entries[0]) : null;
}

export async function getStandWaitlistSummary(
  db: Db,
  input: { raceDayId: number; standId: number; viewerId?: string },
): Promise<StandWaitlistSummary> {
  const viewerIsDemo = input.viewerId
    ? (await queryRows<{ is_demo: boolean }>(db, sql`SELECT is_demo FROM users WHERE id = ${input.viewerId}`))[0]?.is_demo === true
    : false;
  const realmWhere = viewerIsDemo ? sql`` : sql`AND is_demo = false`;
  const [counts] = await queryRows<{ waiting_count: number; offered_count: number }>(
    db,
    sql`
      SELECT
        count(*) FILTER (WHERE status = 'waiting')::int AS waiting_count,
        count(*) FILTER (WHERE status = 'offered')::int AS offered_count
      FROM waitlist_entries
      WHERE race_day_id = ${input.raceDayId} AND stand_id = ${input.standId}
        AND status IN ('waiting', 'offered') ${realmWhere}
    `,
  );
  const viewerEntry = input.viewerId
    ? await loadViewerStandEntry(db, input.raceDayId, input.standId, input.viewerId, viewerIsDemo)
    : null;
  return {
    waitingCount: Number(counts?.waiting_count ?? 0),
    offeredCount: Number(counts?.offered_count ?? 0),
    viewerEntry,
  };
}
