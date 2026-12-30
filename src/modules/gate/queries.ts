import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { requireActor } from '@/modules/access';
import type { Result, Viewer } from '@/modules/identity';
import type { GateDayStats, OpenGateRaceDay } from './types';

interface RawGateDayRow {
  id: number;
  slug: string;
  on_date: string;
  status: 'on_sale' | 'closed';
  gate_open: boolean;
  venue_name_en: string;
  venue_name_ja: string | null;
  venue_timezone: string;
  admitted_count: number;
  total_tickets_count: number;
}

function toGateDayStats(row: RawGateDayRow): GateDayStats {
  return {
    id: Number(row.id),
    slug: row.slug,
    onDate: row.on_date,
    status: row.status,
    gateOpen: Boolean(row.gate_open),
    venueNameEn: row.venue_name_en,
    venueNameJa: row.venue_name_ja,
    venueTimezone: row.venue_timezone,
    admittedCount: Number(row.admitted_count),
    totalTicketsCount: Number(row.total_tickets_count),
  };
}

export async function listOpenGateRaceDays(
  db: Db,
  actor: Viewer | null,
): Promise<Result<OpenGateRaceDay[], 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'gate', 'admin');
  if (!auth.ok) return auth;
  const actorIsDemo = auth.value.isDemo === true;

  const rows = await queryRows<RawGateDayRow>(
    db,
    sql`
      SELECT
        rd.id,
        rd.slug,
        rd.on_date,
        rd.status,
        rd.gate_open,
        v.name_en AS venue_name_en,
        v.name_ja AS venue_name_ja,
        v.timezone AS venue_timezone,
        COALESCE(SUM(CASE WHEN o.is_demo = ${actorIsDemo} AND t.status = 'used' THEN 1 ELSE 0 END), 0)::int AS admitted_count,
        COALESCE(SUM(CASE WHEN o.is_demo = ${actorIsDemo} AND t.status IN ('valid', 'used') THEN 1 ELSE 0 END), 0)::int AS total_tickets_count
      FROM race_days rd
      JOIN venues v ON v.id = rd.venue_id
      LEFT JOIN tickets t ON t.race_day_id = rd.id
      LEFT JOIN orders o ON o.id = t.order_id
      WHERE rd.gate_open = true AND rd.status IN ('on_sale', 'closed')
      GROUP BY rd.id, v.name_en, v.name_ja, v.timezone
      ORDER BY rd.on_date ASC, rd.id ASC
    `,
  );

  return {
    ok: true,
    value: rows.map((row) => {
      const s = toGateDayStats(row);
      return {
        id: s.id,
        slug: s.slug,
        onDate: s.onDate,
        status: s.status,
        venueNameEn: s.venueNameEn,
        venueNameJa: s.venueNameJa,
        venueTimezone: s.venueTimezone,
        admittedCount: s.admittedCount,
        totalTicketsCount: s.totalTicketsCount,
      };
    }),
  };
}

export async function getGateRaceDayStats(
  db: Db,
  actor: Viewer | null,
  slug: string,
): Promise<Result<GateDayStats, 'UNAUTHENTICATED' | 'FORBIDDEN' | 'NOT_FOUND'>> {
  const auth = await requireActor(db, actor, 'gate', 'admin');
  if (!auth.ok) return auth;
  const actorIsDemo = auth.value.isDemo === true;

  const cleanSlug = slug.trim();
  if (cleanSlug.length === 0) return { ok: false, error: 'NOT_FOUND' };

  const rows = await queryRows<RawGateDayRow>(
    db,
    sql`
      SELECT
        rd.id,
        rd.slug,
        rd.on_date,
        rd.status,
        rd.gate_open,
        v.name_en AS venue_name_en,
        v.name_ja AS venue_name_ja,
        v.timezone AS venue_timezone,
        COALESCE(SUM(CASE WHEN o.is_demo = ${actorIsDemo} AND t.status = 'used' THEN 1 ELSE 0 END), 0)::int AS admitted_count,
        COALESCE(SUM(CASE WHEN o.is_demo = ${actorIsDemo} AND t.status IN ('valid', 'used') THEN 1 ELSE 0 END), 0)::int AS total_tickets_count
      FROM race_days rd
      JOIN venues v ON v.id = rd.venue_id
      LEFT JOIN tickets t ON t.race_day_id = rd.id
      LEFT JOIN orders o ON o.id = t.order_id
      WHERE rd.slug = ${cleanSlug}
        AND rd.gate_open = true
        AND rd.status IN ('on_sale', 'closed')
      GROUP BY rd.id, v.name_en, v.name_ja, v.timezone
    `,
  );
  const row = rows[0];
  if (!row) return { ok: false, error: 'NOT_FOUND' };
  return { ok: true, value: toGateDayStats(row) };
}
