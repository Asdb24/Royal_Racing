import { sql, type SQL } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { maskEmailForDemoAdmin } from '@/modules/demo';
import { escapeLikePattern } from '@/modules/race-days';
import type { Result, Viewer } from '@/modules/identity';
import { requireActor } from '@/modules/access';
import type { Currency } from '../types';
import { buildRaceDayFilterSql } from './race-day-filter';
import type {
  AdminOrderFilter,
  AdminOrderListResult,
  AdminOrderSummary,
  OrderStatus,
} from './types';

const ORDERS_PAGE_SIZE = 25;
const ORDER_CODE_RE = /^RR[2-9A-HJ-NP-Z]{8}$/i;
const VALID_STATUSES = new Set<string>([
  'pending',
  'paid',
  'expired',
  'cancelled',
  'partially_refunded',
  'refunded',
]);

export function isExactOrderCode(q: string): boolean {
  return ORDER_CODE_RE.test(q);
}

function buildSearchCondition(q: string, actorIsDemo: boolean): SQL {
  if (ORDER_CODE_RE.test(q)) {
    return sql`o.code = ${q.toUpperCase()}`;
  }
  const pattern = `%${escapeLikePattern(q)}%`;
  const emailMatch = actorIsDemo
    ? sql`(u2.is_demo = true AND u2.email ILIKE ${pattern} ESCAPE '\\')`
    : sql`u2.email ILIKE ${pattern} ESCAPE '\\'`;
  if (q.includes('@')) {
    return sql`o.user_id IN (SELECT u2.id FROM users u2 WHERE ${emailMatch})`;
  }
  return sql`(o.code ILIKE ${pattern} ESCAPE '\\' OR o.user_id IN (SELECT u2.id FROM users u2 WHERE ${emailMatch} OR u2.name ILIKE ${pattern} ESCAPE '\\'))`;
}

function buildWhereSql(filter: AdminOrderFilter, actorIsDemo: boolean): SQL {
  const conditions: SQL[] = [];

  if (filter.status && VALID_STATUSES.has(filter.status)) {
    conditions.push(sql`o.status = ${filter.status}::order_status`);
  }

  const raceDayRaw = filter.raceDay?.trim() ?? '';
  if (raceDayRaw.length > 0) {
    conditions.push(buildRaceDayFilterSql(raceDayRaw));
  }

  const q = filter.q?.trim() ?? '';
  if (q.length > 0) {
    conditions.push(buildSearchCondition(q, actorIsDemo));
  }

  return conditions.length > 0 ? sql.join(conditions, sql` AND `) : sql`true`;
}

interface RawOrderPageRow {
  id: number;
  code: string;
  status: OrderStatus;
  currency: Currency;
  total_minor: number;
  created_at: Date | string;
  buyer_name: string | null;
  buyer_email: string | null;
  buyer_is_demo: boolean | null;
  race_day_id: number;
  race_day_slug: string;
  on_date: string;
  venue_name_en: string;
  venue_name_ja: string | null;
  ticket_count: number;
  refund_count: number;
}

function mapOrderRow(row: RawOrderPageRow, actorIsDemo: boolean): AdminOrderSummary {
  return {
    id: Number(row.id),
    code: row.code,
    status: row.status,
    currency: row.currency,
    totalMinor: Number(row.total_minor),
    createdAt: new Date(row.created_at),
    buyerName: row.buyer_name,
    buyerEmail: maskEmailForDemoAdmin(row.buyer_email, Boolean(row.buyer_is_demo), actorIsDemo),
    raceDayId: Number(row.race_day_id),
    raceDaySlug: row.race_day_slug,
    onDate: row.on_date,
    venueNameEn: row.venue_name_en,
    venueNameJa: row.venue_name_ja,
    ticketCount: Number(row.ticket_count),
    refundCount: Number(row.refund_count),
  };
}

async function fetchOrderPage(
  db: Db,
  whereSql: SQL,
  offset: number,
  actorIsDemo: boolean,
): Promise<AdminOrderSummary[]> {
  const rows = await queryRows<RawOrderPageRow>(
    db,
    sql`
      WITH page_orders AS (
        SELECT o.id, o.code, o.user_id, o.race_day_id, o.status, o.currency, o.total_minor, o.created_at
        FROM orders o
        WHERE ${whereSql}
        ORDER BY o.created_at DESC, o.id DESC
        LIMIT ${ORDERS_PAGE_SIZE} OFFSET ${offset}
      ),
      ticket_agg AS (
        SELECT t.order_id, count(*)::int AS ticket_count
        FROM tickets t
        WHERE t.order_id IN (SELECT id FROM page_orders)
        GROUP BY t.order_id
      ),
      refund_agg AS (
        SELECT r.order_id, count(*)::int AS refund_count
        FROM refunds r
        WHERE r.order_id IN (SELECT id FROM page_orders)
        GROUP BY r.order_id
      )
      SELECT
        po.id, po.code, po.status, po.currency, po.total_minor, po.created_at,
        u.name AS buyer_name, u.email AS buyer_email, u.is_demo AS buyer_is_demo,
        rd.id AS race_day_id, rd.slug AS race_day_slug, rd.on_date::text AS on_date,
        v.name_en AS venue_name_en, v.name_ja AS venue_name_ja,
        coalesce(ta.ticket_count, 0)::int AS ticket_count,
        coalesce(ra.refund_count, 0)::int AS refund_count
      FROM page_orders po
      LEFT JOIN users u ON u.id = po.user_id
      JOIN race_days rd ON rd.id = po.race_day_id
      JOIN venues v ON v.id = rd.venue_id
      LEFT JOIN ticket_agg ta ON ta.order_id = po.id
      LEFT JOIN refund_agg ra ON ra.order_id = po.id
      ORDER BY po.created_at DESC, po.id DESC
    `,
  );
  return rows.map((row) => mapOrderRow(row, actorIsDemo));
}

export async function listAdminOrders(
  db: Db,
  actor: Viewer | null,
  filter: AdminOrderFilter = {},
): Promise<Result<AdminOrderListResult, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;
  const actorIsDemo = auth.value.isDemo === true;

  const whereSql = buildWhereSql(filter, actorIsDemo);
  const [countRow] = await queryRows<{ total: number }>(
    db,
    sql`
      SELECT count(*)::int AS total
      FROM orders o
      WHERE ${whereSql}
    `,
  );
  const total = Number(countRow?.total ?? 0);
  if (total === 0) {
    return { ok: true, value: { items: [], total: 0, page: 1, pages: 1 } };
  }

  const pages = Math.max(1, Math.ceil(total / ORDERS_PAGE_SIZE));
  const rawPage = filter.page ?? 1;
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? Math.min(rawPage, pages) : 1;
  const items = await fetchOrderPage(db, whereSql, (page - 1) * ORDERS_PAGE_SIZE, actorIsDemo);

  return { ok: true, value: { items, total, page, pages } };
}
