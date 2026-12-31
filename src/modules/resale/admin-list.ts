import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import { requireActor } from '@/modules/access';
import type { Currency, StandCode, StandKind } from '@/modules/booking';
import { maskEmailForDemoAdmin } from '@/modules/demo';
import type { Result, Viewer } from '@/modules/identity';
import type {
  AdminResaleFilter,
  AdminResaleListing,
  AdminResaleListResult,
  ResaleListingStatus,
} from './types';

const RESALE_PAGE_SIZE = 25;

interface AdminResaleRow {
  id: number;
  race_day_id: number;
  race_day_slug: string;
  on_date: string;
  stand_code: StandCode;
  stand_kind: StandKind;
  seat_row: string;
  seat_number: number;
  seller_order_code: string;
  seller_email: string | null;
  seller_is_demo: boolean | null;
  buyer_order_code: string | null;
  original_price_minor: number;
  ask_price_minor: number;
  currency: Currency;
  status: ResaleListingStatus;
  is_demo: boolean;
  listed_at: Date | string;
  hold_expires_at: Date | string | null;
  sold_at: Date | string | null;
  resolved_at: Date | string | null;
}

const LISTING_SELECT = sql`
  SELECT
    rl.id, rl.race_day_id, rd.slug AS race_day_slug, rd.on_date::text AS on_date,
    st.code AS stand_code, st.kind AS stand_kind, s.row AS seat_row, s.number AS seat_number,
    so.code AS seller_order_code, u.email AS seller_email, u.is_demo AS seller_is_demo,
    bo.code AS buyer_order_code, rl.original_price_minor, rl.ask_price_minor,
    rl.currency, rl.status, rl.is_demo, rl.listed_at, rl.hold_expires_at, rl.sold_at, rl.resolved_at
  FROM resale_listings rl
  JOIN race_days rd ON rd.id = rl.race_day_id
  JOIN stands st ON st.id = rl.stand_id
  JOIN seats s ON s.id = rl.seat_id
  JOIN orders so ON so.id = rl.seller_order_id
  LEFT JOIN users u ON u.id = rl.seller_user_id
  LEFT JOIN orders bo ON bo.id = COALESCE(rl.sold_to_order_id, rl.held_by_order_id)
`;

function optionalDate(value: Date | string | null): Date | null {
  return value ? new Date(value) : null;
}

function toListing(r: AdminResaleRow, actorIsDemo: boolean): AdminResaleListing {
  return {
    id: Number(r.id),
    raceDayId: Number(r.race_day_id),
    raceDaySlug: r.race_day_slug,
    onDate: r.on_date,
    standCode: r.stand_code,
    seatLabel: r.stand_kind === 'reserved' ? `${r.seat_row}${Number(r.seat_number)}` : null,
    sellerOrderCode: r.seller_order_code,
    sellerEmail: maskEmailForDemoAdmin(
      r.seller_email,
      Boolean(r.seller_is_demo) && Boolean(r.is_demo),
      actorIsDemo,
    ),
    buyerOrderCode: r.buyer_order_code,
    originalPriceMinor: Number(r.original_price_minor),
    askPriceMinor: Number(r.ask_price_minor),
    currency: r.currency,
    status: r.status,
    isDemo: Boolean(r.is_demo),
    demoProtected: actorIsDemo && !r.is_demo,
    listedAt: new Date(r.listed_at),
    holdExpiresAt: optionalDate(r.hold_expires_at),
    soldAt: optionalDate(r.sold_at),
    resolvedAt: optionalDate(r.resolved_at),
  };
}

export async function listAdminResaleListings(
  db: Db,
  actor: Viewer | null,
  filter: AdminResaleFilter = {},
): Promise<Result<AdminResaleListResult, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;
  const where = filter.status ? sql`WHERE rl.status = ${filter.status}::resale_listing_status` : sql``;
  const [countRow] = await queryRows<{ total: number }>(
    db,
    sql`SELECT count(*)::int AS total FROM resale_listings rl ${where}`,
  );
  const total = Number(countRow?.total ?? 0);
  const pages = Math.max(1, Math.ceil(total / RESALE_PAGE_SIZE));
  const rawPage = filter.page ?? 1;
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? Math.min(rawPage, pages) : 1;
  const rows = await queryRows<AdminResaleRow>(
    db,
    sql`${LISTING_SELECT} ${where}
      ORDER BY rl.listed_at DESC, rl.id DESC
      LIMIT ${RESALE_PAGE_SIZE} OFFSET ${(page - 1) * RESALE_PAGE_SIZE}`,
  );
  const items = rows.map((r) => toListing(r, auth.value.isDemo === true));
  return { ok: true, value: { items, total, page, pages } };
}

export async function getAdminResaleListing(
  db: Db,
  actor: Viewer | null,
  listingId: number,
): Promise<Result<AdminResaleListing | null, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;
  if (!isPgId(listingId)) return { ok: true, value: null };
  const [row] = await queryRows<AdminResaleRow>(db, sql`${LISTING_SELECT} WHERE rl.id = ${listingId}`);
  return { ok: true, value: row ? toListing(row, auth.value.isDemo === true) : null };
}
