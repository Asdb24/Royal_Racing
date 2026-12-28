import { sql, type SQL } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { escapeLikePattern } from '@/modules/race-days';
import type { Result, Viewer } from '@/modules/identity';
import { requireActor } from '../actor';
import type { Currency } from '../types';
import type {
  AdminOrderFilter,
  AdminOrderListResult,
  AdminOrderSummary,
  OrderStatus,
} from './types';

const ORDERS_PAGE_SIZE = 25;
const MAX_PG_INT4 = 2_147_483_647;
const ORDER_CODE_RE = /^RR[2-9A-HJ-NP-Z]{8}$/i;
const VALID_STATUSES = new Set<string>([
  'pending',
  'paid',
  'expired',
  'cancelled',
  'partially_refunded',
  'refunded',
]);

interface FilterSqlParts {
  needsRaceDaysJoin: boolean;
  whereSql: SQL;
}

export function isExactOrderCode(q: string): boolean {
  return ORDER_CODE_RE.test(q);
}

function buildSearchCondition(q: string): SQL {
  if (ORDER_CODE_RE.test(q)) {
    return sql`o.code = ${q.toUpperCase()}`;
  }
  const pattern = `%${escapeLikePattern(q)}%`;
  if (q.includes('@')) {
    return sql`o.user_id IN (SELECT u2.id FROM users u2 WHERE u2.email ILIKE ${pattern} ESCAPE '\\')`;
  }
  return sql`(o.code ILIKE ${pattern} ESCAPE '\\' OR o.user_id IN (SELECT u2.id FROM users u2 WHERE u2.email ILIKE ${pattern} ESCAPE '\\' OR u2.name ILIKE ${pattern} ESCAPE '\\'))`;
}

function buildFilterParts(filter: AdminOrderFilter): FilterSqlParts {
  const conditions: SQL[] = [];
  let needsRaceDaysJoin = false;

  if (filter.status && VALID_STATUSES.has(filter.status)) {
    conditions.push(sql`o.status = ${filter.status}::order_status`);
  }

  const raceDayRaw = filter.raceDay?.trim() ?? '';
  if (raceDayRaw.length > 0) {
    if (/^\d+$/.test(raceDayRaw)) {
      const id = Number(raceDayRaw);
      conditions.push(
        Number.isSafeInteger(id) && id >= 1 && id <= MAX_PG_INT4
          ? sql`o.race_day_id = ${id}`
          : sql`false`,
      );
    } else {
      needsRaceDaysJoin = true;
      conditions.push(sql`rd.slug = ${raceDayRaw}`);
    }
  }

  const q = filter.q?.trim() ?? '';
  if (q.length > 0) {
    conditions.push(buildSearchCondition(q));
  }

  return {
    needsRaceDaysJoin,
    whereSql: conditions.length > 0 ? sql.join(conditions, sql` AND `) : sql`true`,
  };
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
  race_day_id: number;
  race_day_slug: string;
  on_date: string;
  venue_name_en: string;
  venue_name_ja: string | null;
  ticket_count: number;
  refund_count: number;
}

function mapOrderRow(row: RawOrderPageRow): AdminOrderSummary {
  return {
    id: Number(row.id),
    code: row.code,
    status: row.status,
    currency: row.currency,
    totalMinor: Number(row.total_minor),
    createdAt: new Date(row.created_at),
    buyerName: row.buyer_name,
    buyerEmail: row.buyer_email,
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
  parts: FilterSqlParts,
  offset: number,
): Promise<AdminOrderSummary[]> {
  const dayJoin = parts.needsRaceDaysJoin
    ? sql`JOIN race_days rd ON rd.id = o.race_day_id`
    : sql``;

  const rows = await queryRows<RawOrderPageRow>(
    db,
    sql`
      WITH page_orders AS (
        SELECT o.id, o.code, o.user_id, o.race_day_id, o.status, o.currency, o.total_minor, o.created_at
        FROM orders o
        ${dayJoin}
        WHERE ${parts.whereSql}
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
        u.name AS buyer_name, u.email AS buyer_email,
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
  return rows.map(mapOrderRow);
}

export async function listAdminOrders(
  db: Db,
  actor: Viewer | null,
  filter: AdminOrderFilter = {},
): Promise<Result<AdminOrderListResult, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;

  const parts = buildFilterParts(filter);
  const dayJoin = parts.needsRaceDaysJoin
    ? sql`JOIN race_days rd ON rd.id = o.race_day_id`
    : sql``;

  const [countRow] = await queryRows<{ total: number }>(
    db,
    sql`
      SELECT count(*)::int AS total
      FROM orders o
      ${dayJoin}
      WHERE ${parts.whereSql}
    `,
  );
  const total = Number(countRow?.total ?? 0);
  if (total === 0) {
    return { ok: true, value: { items: [], total: 0, page: 1, pages: 1 } };
  }

  const pages = Math.max(1, Math.ceil(total / ORDERS_PAGE_SIZE));
  const rawPage = filter.page ?? 1;
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? Math.min(rawPage, pages) : 1;
  const items = await fetchOrderPage(db, parts, (page - 1) * ORDERS_PAGE_SIZE);

  return { ok: true, value: { items, total, page, pages } };
}
