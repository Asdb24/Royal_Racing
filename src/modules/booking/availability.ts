import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { raceDays, users } from '@/db/schema';
import { loadAvailabilityBallot } from './availability-ballot';
import { isBallotBlockingRegularSale } from './ballot-gate';
import { getLimits } from './limits';
import { buyableSeatConditionSql } from './waitlist-guard';
import type {
  Currency,
  RaceDayAvailabilityBallot,
  SalesStatus,
  SeatState,
  SeatType,
  StandAvailability,
  StandCode,
  StandSeat,
} from './types';

export interface GetStandSeatsInput {
  raceDayId: number;
  standCode: StandCode;
  viewerId?: string;
  asOf?: Date;
}

export interface RaceDayAvailabilityResponse {
  serverTime: string;
  salesStatus: SalesStatus;
  stands: StandAvailability[];
  seats: StandSeat[];
  ballot: RaceDayAvailabilityBallot | null;
}

export async function getStandSeats(
  db: Db,
  input: GetStandSeatsInput,
): Promise<StandSeat[]> {
  const viewerId = input.viewerId ?? null;
  const nowExpr = input.asOf
    ? sql`${input.asOf.toISOString()}::timestamptz`
    : sql`clock_timestamp()`;
  const rows = await queryRows<{
    id: number;
    row: string;
    number: number;
    block: number;
    type: SeatType;
    state: SeatState;
  }>(
    db,
    sql`
      WITH now_ts AS (SELECT ${nowExpr} AS ts)
      SELECT
        s.id,
        s.row,
        s.number,
        s.block,
        s.type,
        CASE
          WHEN sc.state = 'sold' THEN 'sold'
          WHEN sc.state = 'waitlist_held' THEN 'waitlist_held'
          WHEN sc.state = 'held' AND sc.expires_at > (SELECT ts FROM now_ts) THEN
            CASE WHEN ${viewerId}::text IS NOT NULL AND sc.user_id = ${viewerId}::text THEN 'mine' ELSE 'held' END
          ELSE 'free'
        END AS state
      FROM race_days rd
      JOIN stands st ON st.venue_id = rd.venue_id AND st.code = ${input.standCode}::stand_code
      JOIN seats s ON s.stand_id = st.id
      LEFT JOIN seat_claims sc ON sc.race_day_id = rd.id AND sc.seat_id = s.id
      WHERE rd.id = ${input.raceDayId}
      ORDER BY s.row ASC, s.number ASC
    `,
  );

  return rows.map((r) => ({
    id: Number(r.id),
    row: r.row,
    number: Number(r.number),
    block: Number(r.block),
    type: r.type,
    state: r.state,
  }));
}

function mapAvailabilityRow(r: {
  stand_code: StandCode;
  free: number;
  wheelchair_free: number;
  price_minor: number;
  currency: Currency;
  waitlist_count: number;
}): StandAvailability {
  const waitlistCount = Number(r.waitlist_count);
  return {
    standCode: r.stand_code,
    free: Number(r.free),
    wheelchairFree: Number(r.wheelchair_free),
    priceMinor: Number(r.price_minor),
    currency: r.currency,
    waitlistCount,
    hasWaitlist: waitlistCount > 0,
  };
}

export async function getAvailability(
  db: Db,
  raceDayId: number,
  opts: { asOf?: Date; viewerIsDemo?: boolean } = {},
): Promise<StandAvailability[]> {
  const nowExpr = opts.asOf
    ? sql`${opts.asOf.toISOString()}::timestamptz`
    : sql`clock_timestamp()`;
  const waitlistRealm = opts.viewerIsDemo === true ? sql`` : sql`AND we.is_demo = false`;
  const rows = await queryRows<{
    stand_code: StandCode;
    free: number;
    wheelchair_free: number;
    price_minor: number;
    currency: Currency;
    waitlist_count: number;
  }>(
    db,
    sql`
      WITH now_ts AS (SELECT ${nowExpr} AS ts)
      SELECT
        st.code AS stand_code, rds.price_minor, rds.currency,
        count(s.id) FILTER (
          WHERE ${buyableSeatConditionSql(sql`${raceDayId}`, sql`(SELECT ts FROM now_ts)`)}
        )::int AS free,
        count(s.id) FILTER (
          WHERE s.type = 'wheelchair'
            AND (sc.seat_id IS NULL OR (sc.state = 'held' AND sc.expires_at <= (SELECT ts FROM now_ts)))
        )::int AS wheelchair_free,
        COALESCE((
          SELECT count(*)::int FROM waitlist_entries we
          WHERE we.race_day_id = rds.race_day_id AND we.stand_id = rds.stand_id
            AND we.status = 'waiting' ${waitlistRealm}
        ), 0)::int AS waitlist_count
      FROM race_day_stands rds
      JOIN stands st ON st.id = rds.stand_id
      JOIN seats s ON s.stand_id = st.id
      LEFT JOIN seat_claims sc ON sc.race_day_id = rds.race_day_id AND sc.seat_id = s.id
      WHERE rds.race_day_id = ${raceDayId}
      GROUP BY st.code, rds.race_day_id, rds.stand_id, rds.price_minor, rds.currency
      ORDER BY CASE st.code WHEN 'bend' THEN 1 WHEN 'main' THEN 2 WHEN 'finish' THEN 3 ELSE 4 END
    `,
  );
  return rows.map(mapAvailabilityRow);
}

export function computeSalesStatus(
  status: 'on_sale' | 'closed' | 'cancelled' | 'finished',
  firstRaceAt: Date,
  asOf: Date,
  salesCloseMinutes: number,
): SalesStatus {
  if (status !== 'on_sale') return status;
  const cutoffMs = firstRaceAt.getTime() - salesCloseMinutes * 60_000;
  return cutoffMs > asOf.getTime() ? 'on_sale' : 'closed';
}

export async function getRaceDayAvailability(
  db: Db,
  input: { slug: string; standCode?: StandCode; viewerId?: string },
): Promise<RaceDayAvailabilityResponse | null> {
  const [day] = await db
    .select({
      id: raceDays.id,
      status: raceDays.status,
      firstRaceAt: raceDays.firstRaceAt,
    })
    .from(raceDays)
    .where(eq(raceDays.slug, input.slug));
  if (!day || day.status === 'draft') {
    return null;
  }

  const clockRows = await queryRows<{ now: Date | string }>(
    db,
    sql`SELECT clock_timestamp() AS now`,
  );
  const asOf = new Date(clockRows[0]!.now);
  const limits = await getLimits(db);
  const baseSalesStatus = computeSalesStatus(day.status, day.firstRaceAt, asOf, limits.salesCloseMinutes);
  const ballot = await loadAvailabilityBallot(db, day.id, input.viewerId);
  const salesStatus: SalesStatus =
    baseSalesStatus === 'on_sale' &&
    isBallotBlockingRegularSale(
      ballot
        ? {
            status: ballot.status,
            claimEndsAt: ballot.claimEndsAt ? new Date(ballot.claimEndsAt) : null,
          }
        : null,
      asOf,
    )
      ? 'ballot_only'
      : baseSalesStatus;
  const viewerIsDemo = input.viewerId
    ? (await db.select({ isDemo: users.isDemo }).from(users).where(eq(users.id, input.viewerId)))[0]?.isDemo === true
    : false;
  const serverTime = asOf.toISOString();
  const standsSummary = await getAvailability(db, day.id, { asOf, viewerIsDemo });
  const standSeats = input.standCode
    ? await getStandSeats(db, {
        raceDayId: day.id,
        standCode: input.standCode,
        viewerId: input.viewerId,
        asOf,
      })
    : [];

  return {
    serverTime,
    salesStatus,
    stands: standsSummary,
    seats: standSeats,
    ballot,
  };
}
