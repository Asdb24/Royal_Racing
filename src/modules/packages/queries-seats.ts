import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import type { PackageReservedStandCode, PackageSeatState } from './types';

interface SeatQueryRow {
  seat_id: number;
  block: number;
  row: string;
  number: number;
  type: PackageSeatState['type'];
  blocked_count: number;
  held_by_viewer_count: number;
  day_count: number;
  blocked_day_ids: unknown;
  held_by_viewer_day_ids: unknown;
}

function toSortedIntArray(raw: unknown): number[] {
  if (Array.isArray(raw)) {
    return raw.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0).sort((a, b) => a - b);
  }
  if (typeof raw === 'string' && raw.startsWith('{') && raw.endsWith('}')) {
    const inner = raw.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(',').map((v) => Number(v.trim())).filter((n) => Number.isInteger(n) && n > 0).sort((a, b) => a - b);
  }
  return [];
}

function mapSeatRow(r: SeatQueryRow): PackageSeatState {
  const blocked = Number(r.blocked_count);
  const heldByViewer = Number(r.held_by_viewer_count);
  const dayCount = Number(r.day_count);
  const state: PackageSeatState['state'] =
    dayCount === 0 || blocked > 0
      ? 'unavailable'
      : heldByViewer === dayCount
        ? 'held_by_you'
        : heldByViewer > 0
          ? 'unavailable'
          : 'free';
  return {
    seatId: Number(r.seat_id),
    block: Number(r.block),
    row: r.row,
    number: Number(r.number),
    type: r.type,
    state,
    blockedRaceDayIds: toSortedIntArray(r.blocked_day_ids),
    heldByViewerRaceDayIds: toSortedIntArray(r.held_by_viewer_day_ids),
  };
}

export async function getPackageStandSeats(
  db: Db,
  input: { packageId: number; standCode: PackageReservedStandCode; viewerId?: string; viewerIsDemo?: boolean },
): Promise<PackageSeatState[]> {
  if (!isPgId(input.packageId)) return [];
  const demoFlag = Boolean(input.viewerIsDemo);
  const rows = await queryRows<SeatQueryRow>(
    db,
    sql`
      WITH pkg_days AS (
        SELECT prd.race_day_id FROM package_race_days prd
        JOIN packages p ON p.id = prd.package_id
        WHERE prd.package_id = ${input.packageId} AND p.is_demo = ${demoFlag}
      ),
      pkg_venue AS (
        SELECT venue_id FROM packages WHERE id = ${input.packageId} AND is_demo = ${demoFlag}
      )
      SELECT
        s.id AS seat_id, s.block, s.row, s.number, s.type,
        (SELECT count(*)::int FROM pkg_days) AS day_count,
        count(sc.seat_id) FILTER (
          WHERE sc.state IN ('sold', 'waitlist_held')
            OR (sc.state = 'held' AND sc.expires_at > clock_timestamp() AND sc.user_id IS DISTINCT FROM ${input.viewerId ?? null})
        )::int AS blocked_count,
        count(sc.seat_id) FILTER (
          WHERE sc.state = 'held' AND sc.expires_at > clock_timestamp() AND sc.user_id = ${input.viewerId ?? null}
        )::int AS held_by_viewer_count,
        COALESCE(
          array_agg(DISTINCT sc.race_day_id ORDER BY sc.race_day_id ASC) FILTER (
            WHERE sc.state IN ('sold', 'waitlist_held')
              OR (sc.state = 'held' AND sc.expires_at > clock_timestamp() AND sc.user_id IS DISTINCT FROM ${input.viewerId ?? null})
          ),
          ARRAY[]::int[]
        ) AS blocked_day_ids,
        COALESCE(
          array_agg(DISTINCT sc.race_day_id ORDER BY sc.race_day_id ASC) FILTER (
            WHERE sc.state = 'held' AND sc.expires_at > clock_timestamp() AND sc.user_id = ${input.viewerId ?? null}
          ),
          ARRAY[]::int[]
        ) AS held_by_viewer_day_ids
      FROM seats s
      JOIN stands st ON st.id = s.stand_id
      JOIN pkg_venue pv ON pv.venue_id = st.venue_id
      LEFT JOIN seat_claims sc ON sc.seat_id = s.id AND sc.race_day_id IN (SELECT race_day_id FROM pkg_days)
      WHERE st.code = ${input.standCode} AND st.kind = 'reserved'
      GROUP BY s.id
      ORDER BY s.block ASC, s.row ASC, s.number ASC
    `,
  );
  return rows.map(mapSeatRow);
}
