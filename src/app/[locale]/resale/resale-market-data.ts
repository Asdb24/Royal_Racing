import { sql } from 'drizzle-orm';
import { db, queryRows, type Db } from '@/db/client';
import { getLimits } from '@/modules/booking';
import type { Viewer } from '@/modules/identity';
import type { TrackDirection } from '@/lib/stand-names';
import {
  listPublicResaleListings,
  listResaleFilterOptions,
  type PublicResaleListing,
  type ResaleFilterOptions,
} from '@/modules/resale';
import {
  parseResaleMarketParams,
  type ParsedResaleMarketParams,
  type RawSearchParams,
} from './resale-market-params';

export interface ActiveResaleHoldSummary {
  code: string;
  listingId: number;
  expiresAtIso: string;
}

export interface ResaleMarketPageData {
  items: PublicResaleListing[];
  nextCursor: string | null;
  filterOptions: ResaleFilterOptions;
  parsed: ParsedResaleMarketParams;
  directionsByRaceDay: Record<number, TrackDirection>;
  activeHold: ActiveResaleHoldSummary | null;
  viewerIsDemo: boolean;
}

async function loadVenueDirections(
  database: Db,
  raceDayIds: readonly number[],
): Promise<Record<number, TrackDirection>> {
  const uniqueIds = [...new Set(raceDayIds)];
  if (uniqueIds.length === 0) return {};
  const rows = await queryRows<{ race_day_id: number; direction: TrackDirection }>(
    database,
    sql`
      SELECT rd.id AS race_day_id, v.direction
      FROM race_days rd
      JOIN venues v ON v.id = rd.venue_id
      WHERE rd.id = ANY(${sql.param(uniqueIds)}::int[])
    `,
  );
  const map: Record<number, TrackDirection> = {};
  for (const row of rows) map[Number(row.race_day_id)] = row.direction;
  return map;
}

async function loadActiveResaleHold(
  database: Db,
  viewerId: string | undefined,
): Promise<ActiveResaleHoldSummary | null> {
  if (!viewerId) return null;
  const [row] = await queryRows<{ code: string; resale_listing_id: number; expires_at: Date | string }>(
    database,
    sql`
      SELECT code, resale_listing_id, expires_at
      FROM orders
      WHERE user_id = ${viewerId}
        AND status = 'pending'
        AND resale_listing_id IS NOT NULL
        AND expires_at > clock_timestamp()
      ORDER BY id DESC
      LIMIT 1
    `,
  );
  if (!row) return null;
  return {
    code: row.code,
    listingId: Number(row.resale_listing_id),
    expiresAtIso: new Date(row.expires_at).toISOString(),
  };
}

export async function loadResaleMarketPageData(
  rawParams: RawSearchParams,
  viewer: Viewer | null,
): Promise<ResaleMarketPageData> {
  const database = db();
  const viewerIsDemo = viewer?.isDemo === true;
  const filterOptions = await listResaleFilterOptions(database, { viewerIsDemo });
  const parsed = parseResaleMarketParams(rawParams, filterOptions);

  const [page, activeHold] = await Promise.all([
    parsed.unmatchedFilter
      ? Promise.resolve({ items: [], nextCursor: null })
      : listPublicResaleListings(database, {
          raceDayId: parsed.raceDayId,
          standId: parsed.standId,
          sort: parsed.sort,
          cursor: parsed.cursor,
          viewerIsDemo,
        }),
    loadActiveResaleHold(database, viewer?.id),
  ]);

  const directionsByRaceDay = await loadVenueDirections(
    database,
    page.items.map((item) => item.raceDayId),
  );

  return {
    items: page.items,
    nextCursor: page.nextCursor,
    filterOptions,
    parsed,
    directionsByRaceDay,
    activeHold,
    viewerIsDemo,
  };
}

export async function countAvailableResaleForRaceDay(
  database: Db,
  raceDayId: number,
  opts: { viewerIsDemo?: boolean } = {},
): Promise<number> {
  const limits = await getLimits(database);
  const [row] = await queryRows<{ c: number }>(
    database,
    sql`
      SELECT count(*)::int AS c
      FROM resale_listings rl
      JOIN race_days rd ON rd.id = rl.race_day_id
      JOIN tickets t ON t.id = rl.ticket_id
      WHERE rl.race_day_id = ${raceDayId}
        AND rl.status = 'listed'
        AND rl.is_demo = ${opts.viewerIsDemo === true}
        AND rd.status = 'on_sale'
        AND rd.first_race_at - make_interval(mins => ${limits.salesCloseMinutes}) > clock_timestamp()
        AND t.status = 'valid'
    `,
  );
  return Number(row?.c ?? 0);
}
