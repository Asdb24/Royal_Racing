import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { resolveRaceDaySaleState } from '@/ui/race-day';

interface HomeCanSellRow {
  slug: string;
  status: 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled';
  on_date: string;
  first_race_at: Date | string;
  venue_status: 'active' | 'closed' | 'suspended';
  timezone: string;
  server_time: Date | string;
  sales_close_minutes: number | string | null;
  stand_count: number | string;
  available_seats: number | string;
  has_active_ballot: boolean;
}

function buildCanSellSql(uniqueSlugs: readonly string[]) {
  const slugList = sql.join(uniqueSlugs.map((slug) => sql`${slug}`), sql`, `);
  return sql`
    WITH now_ts AS (SELECT clock_timestamp() AS ts),
    close_cfg AS (
      SELECT (value #>> '{}')::int AS minutes FROM settings WHERE key = 'sales_close_minutes'
    )
    SELECT
      rd.slug, rd.status, rd.on_date, rd.first_race_at,
      v.status AS venue_status, v.timezone,
      (SELECT ts FROM now_ts) AS server_time,
      (SELECT minutes FROM close_cfg) AS sales_close_minutes,
      count(DISTINCT rds.stand_id)::int AS stand_count,
      count(s.id) FILTER (
        WHERE sc.seat_id IS NULL OR (sc.state = 'held' AND sc.expires_at <= (SELECT ts FROM now_ts))
      )::int AS available_seats,
      EXISTS (
        SELECT 1 FROM lotteries l
        WHERE l.race_day_id = rd.id
          AND (
            l.status IN ('scheduled', 'open')
            OR (l.status = 'claim_window' AND l.claim_ends_at > (SELECT ts FROM now_ts))
          )
      ) AS has_active_ballot
    FROM race_days rd
    JOIN venues v ON v.id = rd.venue_id
    LEFT JOIN race_day_stands rds ON rds.race_day_id = rd.id
    LEFT JOIN seats s ON s.stand_id = rds.stand_id
    LEFT JOIN seat_claims sc ON sc.race_day_id = rd.id AND sc.seat_id = s.id
    WHERE rd.slug IN (${slugList})
    GROUP BY rd.id, rd.slug, rd.status, rd.on_date, rd.first_race_at, v.status, v.timezone
  `;
}

export async function loadCanSellBySlug(
  database: Db,
  slugs: readonly string[],
): Promise<Record<string, boolean>> {
  const uniqueSlugs = [...new Set(slugs.filter(Boolean))];
  if (uniqueSlugs.length === 0) return {};

  const rows = await queryRows<HomeCanSellRow>(database, buildCanSellSql(uniqueSlugs));
  const out: Record<string, boolean> = {};
  for (const row of rows) {
    const closeMinutes = Number(row.sales_close_minutes ?? 60);
    out[row.slug] = resolveRaceDaySaleState(
      {
        status: row.status === 'on_sale' && row.has_active_ballot ? 'ballot_only' : row.status,
        onDate: row.on_date,
        firstRaceAt: new Date(row.first_race_at),
        venueStatus: row.venue_status,
        timezone: row.timezone,
        standCount: Number(row.stand_count),
      },
      {
        now: new Date(row.server_time),
        salesCloseMinutes: Number.isFinite(closeMinutes) ? closeMinutes : 60,
        availableSeats: Number(row.available_seats),
      },
    ).canBuyNow;
  }
  return out;
}
