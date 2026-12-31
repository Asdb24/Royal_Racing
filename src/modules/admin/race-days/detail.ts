import { asc, eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { raceDays, raceSeries, races, venues } from '@/db/schema';
import type { Result, Viewer } from '@/modules/identity';
import { requireActor } from '@/modules/access';
import { readSettingsSnapshot, toRefundPolicy } from '../settings';
import type {
  AdminRaceDayDetail,
  AdminStandPriceRow,
  Country,
  Currency,
  OnSaleBlockReason,
  RaceDayStatus,
  StandCode,
  StandKind,
} from '../types';
import { orderIsLiveOnDay } from './live-orders';
import { allowedTransitionsFor } from './status';

interface StandQueryRow {
  stand_id: number;
  code: StandCode;
  kind: StandKind;
  capacity: number;
  covered: boolean;
  price_minor: number | null;
  sold_count: number;
  held_count: number;
  waiting_count: number;
  offered_count: number;
}

async function fetchDayStands(
  db: Db,
  raceDayId: number,
  venueId: number,
  currency: Currency,
): Promise<AdminStandPriceRow[]> {
  const rows = await queryRows<StandQueryRow>(
    db,
    sql`
      SELECT
        st.id AS stand_id,
        st.code,
        st.kind,
        st.capacity,
        st.covered,
        rds.price_minor,
        count(sc.seat_id) FILTER (WHERE sc.state = 'sold')::int AS sold_count,
        count(sc.seat_id) FILTER (WHERE sc.state = 'waitlist_held' OR (sc.state = 'held' AND sc.expires_at > clock_timestamp()))::int AS held_count,
        COALESCE((
          SELECT count(*)::int FROM waitlist_entries we
          WHERE we.race_day_id = ${raceDayId} AND we.stand_id = st.id AND we.status = 'waiting'
        ), 0)::int AS waiting_count,
        COALESCE((
          SELECT count(*)::int FROM waitlist_entries we
          WHERE we.race_day_id = ${raceDayId} AND we.stand_id = st.id AND we.status = 'offered'
        ), 0)::int AS offered_count
      FROM stands st
      LEFT JOIN race_day_stands rds
        ON rds.stand_id = st.id AND rds.race_day_id = ${raceDayId}
      LEFT JOIN seats s ON s.stand_id = st.id
      LEFT JOIN seat_claims sc
        ON sc.race_day_id = ${raceDayId} AND sc.seat_id = s.id
      WHERE st.venue_id = ${venueId}
      GROUP BY st.id, st.code, st.kind, st.capacity, st.covered, rds.price_minor
      ORDER BY CASE st.code WHEN 'bend' THEN 1 WHEN 'main' THEN 2 WHEN 'finish' THEN 3 ELSE 4 END, st.id
    `,
  );

  return rows.map((row) => {
    const capacity = Number(row.capacity);
    const soldCount = Number(row.sold_count);
    const heldCount = Number(row.held_count);
    return {
      standId: Number(row.stand_id),
      code: row.code,
      kind: row.kind,
      capacity,
      covered: row.covered,
      priceMinor: row.price_minor === null ? null : Number(row.price_minor),
      currency,
      soldCount,
      heldCount,
      freeCount: Math.max(0, capacity - soldCount - heldCount),
      waitingCount: Number(row.waiting_count),
      offeredCount: Number(row.offered_count),
    };
  });
}

async function fetchOrderCountsForDay(
  db: Db,
  raceDayId: number,
): Promise<{ activeOrderCount: number; totalOrderCount: number }> {
  const [row] = await queryRows<{ active_c: number; total_c: number }>(
    db,
    sql`
      SELECT
        count(*) FILTER (
          WHERE (o.status IN ('paid', 'partially_refunded') AND ${orderIsLiveOnDay(raceDayId)})
            OR (o.status = 'pending' AND o.expires_at > clock_timestamp())
        )::int AS active_c,
        count(*)::int AS total_c
      FROM orders o
      WHERE EXISTS (
        SELECT 1 FROM order_items oi
        WHERE oi.order_id = o.id AND oi.race_day_id = ${raceDayId}
      )
    `,
  );
  return {
    activeOrderCount: Number(row?.active_c ?? 0),
    totalOrderCount: Number(row?.total_c ?? 0),
  };
}

async function fetchDayHeader(db: Db, slug: string) {
  const [day] = await db
    .select({
      id: raceDays.id,
      slug: raceDays.slug,
      onDate: raceDays.onDate,
      firstRaceAt: raceDays.firstRaceAt,
      timeEstimated: raceDays.timeEstimated,
      status: raceDays.status,
      dateStatus: raceDays.dateStatus,
      version: raceDays.version,
      gateOpen: raceDays.gateOpen,
      refundPolicy: raceDays.refundPolicy,
      venueId: venues.id,
      venueSlug: venues.slug,
      venueNameEn: venues.nameEn,
      venueNameJa: venues.nameJa,
      country: venues.country,
      region: venues.region,
      timezone: venues.timezone,
      currency: venues.currency,
    })
    .from(raceDays)
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(eq(raceDays.slug, slug));
  return day ?? null;
}

async function fetchDayRaces(db: Db, raceDayId: number) {
  return db
    .select({
      id: races.id,
      nameEn: raceSeries.nameEn,
      nameJa: raceSeries.nameJa,
      grade: races.grade,
      localGrade: races.localGrade,
      surface: races.surface,
      distanceM: races.distanceM,
      dateStatus: races.dateStatus,
    })
    .from(races)
    .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
    .where(eq(races.raceDayId, raceDayId))
    .orderBy(
      sql`CASE ${races.grade} WHEN 'G1' THEN 1 WHEN 'G2' THEN 2 WHEN 'G3' THEN 3 ELSE 4 END`,
      asc(raceSeries.slug),
      asc(races.id),
    );
}

export async function getAdminRaceDay(
  db: Db,
  actor: Viewer | null,
  slug: string,
): Promise<Result<AdminRaceDayDetail | null, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;

  const day = await fetchDayHeader(db, slug);
  if (!day) return { ok: true, value: null };

  const [standRows, raceRows, orderCounts, settingsSnap, clockRows] = await Promise.all([
    fetchDayStands(db, day.id, day.venueId, day.currency as Currency),
    fetchDayRaces(db, day.id),
    fetchOrderCountsForDay(db, day.id),
    readSettingsSnapshot(db),
    queryRows<{ now: Date | string }>(db, sql`SELECT clock_timestamp() AS now`),
  ]);

  const nowMs = new Date(clockRows[0]!.now).getTime();
  const cutoffMs = day.firstRaceAt.getTime() - settingsSnap.values.salesCloseMinutes * 60_000;
  const onSaleBlockReasons: OnSaleBlockReason[] = [];
  if (!standRows.some((s) => s.priceMinor !== null)) onSaleBlockReasons.push('NO_PRICES');
  if (cutoffMs <= nowMs) onSaleBlockReasons.push('PAST_CUTOFF');

  return {
    ok: true,
    value: {
      id: day.id,
      slug: day.slug,
      onDate: day.onDate,
      firstRaceAt: day.firstRaceAt,
      timeEstimated: day.timeEstimated,
      status: day.status as RaceDayStatus,
      dateStatus: day.dateStatus,
      version: day.version,
      gateOpen: day.gateOpen,
      finishBlockedBeforeStart: day.firstRaceAt.getTime() > nowMs,
      refundPolicy: day.refundPolicy,
      currentDefaultRefundPolicy: toRefundPolicy(settingsSnap.values),
      salesCloseMinutes: settingsSnap.values.salesCloseMinutes,
      venueId: day.venueId,
      venueSlug: day.venueSlug,
      venueNameEn: day.venueNameEn,
      venueNameJa: day.venueNameJa,
      country: day.country as Country,
      region: day.region,
      timezone: day.timezone,
      currency: day.currency as Currency,
      activeOrderCount: orderCounts.activeOrderCount,
      totalOrderCount: orderCounts.totalOrderCount,
      stands: standRows,
      races: raceRows,
      allowedTransitions: allowedTransitionsFor(day.status as RaceDayStatus),
      onSaleBlockReasons,
    },
  };
}
