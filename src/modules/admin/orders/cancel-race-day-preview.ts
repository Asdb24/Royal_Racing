import { isPgId } from '@/db/int4';
import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { raceDays, venues } from '@/db/schema';
import type { Result, Viewer } from '@/modules/identity';
import { requireActor } from '@/modules/access';
import type { Currency, RaceDayStatus } from '../types';
import type {
  CancelRaceDayCurrencyTotal,
  CancelRaceDayPreview,
  CancelRaceDaySnapshot,
} from './types';

async function fetchRaceDayForPreview(db: Db, raceDayIdOrSlug: number | string) {
  const whereClause =
    typeof raceDayIdOrSlug === 'number'
      ? eq(raceDays.id, raceDayIdOrSlug)
      : eq(raceDays.slug, raceDayIdOrSlug);

  const [row] = await db
    .select({
      id: raceDays.id,
      slug: raceDays.slug,
      onDate: raceDays.onDate,
      firstRaceAt: raceDays.firstRaceAt,
      status: raceDays.status,
      gateOpen: raceDays.gateOpen,
      venueId: venues.id,
      venueNameEn: venues.nameEn,
      venueNameJa: venues.nameJa,
      venueTimezone: venues.timezone,
      venueCurrency: venues.currency,
    })
    .from(raceDays)
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(whereClause);
  return row ?? null;
}

async function fetchOrderCounts(db: Db, raceDayId: number) {
  const [countsRow] = await queryRows<{
    pending_orders: number;
    refundable_orders: number;
    refundable_tickets: number;
    active_add_ons: number;
  }>(
    db,
    sql`
      SELECT
        (SELECT count(*)::int FROM orders o
          WHERE o.status = 'pending'
            AND EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id AND oi.race_day_id = ${raceDayId})
        ) AS pending_orders,
        (SELECT count(*)::int FROM orders o
          WHERE o.status IN ('paid', 'partially_refunded')
            AND EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id AND oi.race_day_id = ${raceDayId})
            AND (
              EXISTS (SELECT 1 FROM tickets t WHERE t.order_id = o.id AND t.race_day_id = ${raceDayId} AND t.status IN ('valid', 'used'))
              OR EXISTS (
                SELECT 1 FROM order_add_ons oa
                JOIN race_day_add_ons rdao ON rdao.id = oa.race_day_add_on_id
                WHERE oa.order_id = o.id AND rdao.race_day_id = ${raceDayId} AND oa.cancelled_at IS NULL
              )
            )
        ) AS refundable_orders,
        (SELECT count(*)::int FROM tickets t
          JOIN orders o ON o.id = t.order_id
          WHERE t.race_day_id = ${raceDayId}
            AND o.status IN ('paid', 'partially_refunded')
            AND t.status IN ('valid', 'used')
        ) AS refundable_tickets,
        (SELECT count(*)::int FROM order_add_ons oa
          JOIN race_day_add_ons rdao ON rdao.id = oa.race_day_add_on_id
          JOIN orders o ON o.id = oa.order_id
          WHERE rdao.race_day_id = ${raceDayId}
            AND o.status IN ('paid', 'partially_refunded')
            AND oa.cancelled_at IS NULL
        ) AS active_add_ons
    `,
  );
  return {
    pendingOrders: Number(countsRow?.pending_orders ?? 0),
    refundableOrders: Number(countsRow?.refundable_orders ?? 0),
    refundableTickets: Number(countsRow?.refundable_tickets ?? 0),
    activeAddOns: Number(countsRow?.active_add_ons ?? 0),
  };
}

async function fetchTotalsByCurrency(
  db: Db,
  raceDayId: number,
): Promise<CancelRaceDayCurrencyTotal[]> {
  const currencyRows = await queryRows<{
    currency: Currency;
    order_count: number;
    ticket_count: number;
    amount_minor: number;
  }>(
    db,
    sql`
      WITH ref_orders AS (
        SELECT o.id, o.currency
        FROM orders o
        WHERE o.status IN ('paid', 'partially_refunded')
          AND EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id AND oi.race_day_id = ${raceDayId})
          AND (
            EXISTS (SELECT 1 FROM tickets t WHERE t.order_id = o.id AND t.race_day_id = ${raceDayId} AND t.status IN ('valid', 'used'))
            OR EXISTS (
              SELECT 1 FROM order_add_ons oa
              JOIN race_day_add_ons rdao ON rdao.id = oa.race_day_add_on_id
              WHERE oa.order_id = o.id AND rdao.race_day_id = ${raceDayId} AND oa.cancelled_at IS NULL
            )
          )
      ),
      ticket_totals AS (
        SELECT t.order_id, count(*)::int AS tc, coalesce(sum(oi.price_minor), 0)::bigint AS tm
        FROM tickets t JOIN order_items oi ON oi.id = t.order_item_id
        WHERE t.order_id IN (SELECT id FROM ref_orders) AND t.race_day_id = ${raceDayId} AND t.status IN ('valid', 'used')
        GROUP BY t.order_id
      ),
      addon_totals AS (
        SELECT oa.order_id, coalesce(sum(oa.unit_minor * oa.quantity), 0)::bigint AS am
        FROM order_add_ons oa
        JOIN race_day_add_ons rdao ON rdao.id = oa.race_day_add_on_id
        WHERE oa.order_id IN (SELECT id FROM ref_orders) AND rdao.race_day_id = ${raceDayId} AND oa.cancelled_at IS NULL
        GROUP BY oa.order_id
      )
      SELECT
        ro.currency,
        count(*)::int AS order_count,
        coalesce(sum(coalesce(tt.tc, 0)), 0)::int AS ticket_count,
        coalesce(sum(coalesce(tt.tm, 0) + coalesce(at.am, 0)), 0)::bigint AS amount_minor
      FROM ref_orders ro
      LEFT JOIN ticket_totals tt ON tt.order_id = ro.id
      LEFT JOIN addon_totals at ON at.order_id = ro.id
      GROUP BY ro.currency ORDER BY ro.currency
    `,
  );
  return currencyRows.map((r) => ({
    currency: r.currency,
    orderCount: Number(r.order_count),
    ticketCount: Number(r.ticket_count),
    amountMinor: Number(r.amount_minor),
  }));
}

export async function fetchCancelOrderSnapshot(
  db: Db,
  raceDayId: number,
): Promise<CancelRaceDaySnapshot> {
  const counts = await fetchOrderCounts(db, raceDayId);
  const totalsByCurrency = await fetchTotalsByCurrency(db, raceDayId);
  return { ...counts, totalsByCurrency };
}

export async function previewCancelRaceDay(
  db: Db,
  actor: Viewer | null,
  raceDayIdOrSlug: number | string,
): Promise<Result<CancelRaceDayPreview | null, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;

  if (
    typeof raceDayIdOrSlug === 'number' &&
    !isPgId(raceDayIdOrSlug)
  ) {
    return { ok: true, value: null };
  }

  const day = await fetchRaceDayForPreview(db, raceDayIdOrSlug);
  if (!day) return { ok: true, value: null };

  const [counts, totalsByCurrency] = await Promise.all([
    fetchOrderCounts(db, day.id),
    fetchTotalsByCurrency(db, day.id),
  ]);
  const status = day.status as RaceDayStatus;

  return {
    ok: true,
    value: {
      raceDay: {
        id: day.id,
        slug: day.slug,
        onDate: day.onDate,
        firstRaceAt: day.firstRaceAt,
        status,
        gateOpen: day.gateOpen,
      },
      venue: {
        id: day.venueId,
        nameEn: day.venueNameEn,
        nameJa: day.venueNameJa,
        timezone: day.venueTimezone,
        currency: day.venueCurrency as Currency,
      },
      ...counts,
      totalsByCurrency,
      canCancel:
        status !== 'finished' &&
        (status !== 'cancelled' || counts.pendingOrders > 0 || counts.refundableOrders > 0),
      isResuming:
        status === 'cancelled' && (counts.pendingOrders > 0 || counts.refundableOrders > 0),
    },
  };
}
