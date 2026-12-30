import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import type { StandCode } from '@/modules/booking';
import type { LotteryEntryStatus, LotteryStatus, PublicLotterySummary } from './types';

interface SummaryRow {
  id: number;
  race_day_id: number;
  race_day_slug: string;
  on_date: string;
  first_race_at: Date | string;
  venue_name_en: string;
  venue_name_ja: string | null;
  status: LotteryStatus;
  registration_opens_at: Date | string;
  registration_closes_at: Date | string;
  claim_window_hours: number;
  claim_ends_at: Date | string | null;
  seed_commitment: string;
  has_proof: boolean;
  is_demo: boolean;
}

function mapSummary(
  r: SummaryRow,
  viewerEntry: PublicLotterySummary['viewerEntry'],
): PublicLotterySummary {
  return {
    id: Number(r.id),
    raceDayId: Number(r.race_day_id),
    raceDaySlug: r.race_day_slug,
    onDate: r.on_date,
    firstRaceAt: new Date(r.first_race_at),
    venueNameEn: r.venue_name_en,
    venueNameJa: r.venue_name_ja,
    status: r.status,
    registrationOpensAt: new Date(r.registration_opens_at),
    registrationClosesAt: new Date(r.registration_closes_at),
    claimWindowHours: Number(r.claim_window_hours),
    claimEndsAt: r.claim_ends_at ? new Date(r.claim_ends_at) : null,
    seedCommitment: r.seed_commitment,
    hasProof: Boolean(r.has_proof),
    isDemo: Boolean(r.is_demo),
    viewerEntry,
  };
}

async function fetchViewerEntries(
  db: Db,
  viewerId: string | undefined,
  lotteryIds: readonly number[],
): Promise<Map<number, NonNullable<PublicLotterySummary['viewerEntry']>>> {
  const map = new Map<number, NonNullable<PublicLotterySummary['viewerEntry']>>();
  if (!viewerId || lotteryIds.length === 0) return map;
  const idList = sql.join(lotteryIds.map((id) => sql`${id}::int`), sql`, `);
  const rows = await queryRows<{
    lottery_id: number; entry_id: number; stand_id: number; stand_code: StandCode;
    quantity: number; status: LotteryEntryStatus; claim_expires_at: Date | string | null;
  }>(
    db,
    sql`
      SELECT DISTINCT ON (le.lottery_id)
        le.lottery_id, le.id AS entry_id, le.stand_id, st.code AS stand_code,
        le.quantity, le.status, le.claim_expires_at
      FROM lottery_entries le JOIN stands st ON st.id = le.stand_id
      WHERE le.lottery_id IN (${idList}) AND le.user_id = ${viewerId}
        AND le.status NOT IN ('withdrawn', 'cancelled')
      ORDER BY le.lottery_id, le.id DESC
    `,
  );
  for (const r of rows) {
    map.set(Number(r.lottery_id), {
      id: Number(r.entry_id), standId: Number(r.stand_id), standCode: r.stand_code,
      quantity: Number(r.quantity), status: r.status,
      claimExpiresAt: r.claim_expires_at ? new Date(r.claim_expires_at) : null,
    });
  }
  return map;
}

export async function getPublicLotteryList(
  db: Db,
  opts: { viewerId?: string; includeCompleted?: boolean } = {},
): Promise<PublicLotterySummary[]> {
  const statusFilter = opts.includeCompleted
    ? sql`1 = 1`
    : sql`l.status IN ('scheduled', 'open', 'claim_window')`;
  const rows = await queryRows<SummaryRow>(
    db,
    sql`
      SELECT
        l.id, l.race_day_id, rd.slug AS race_day_slug, rd.on_date,
        rd.first_race_at, v.name_en AS venue_name_en, v.name_ja AS venue_name_ja,
        l.status, l.registration_opens_at, l.registration_closes_at,
        l.claim_window_hours, l.claim_ends_at, l.seed_commitment,
        (l.seed_revealed IS NOT NULL) AS has_proof, l.is_demo
      FROM lotteries l JOIN race_days rd ON rd.id = l.race_day_id JOIN venues v ON v.id = rd.venue_id
      WHERE ${statusFilter}
      ORDER BY rd.on_date ASC, l.id ASC
    `,
  );
  const viewerMap = await fetchViewerEntries(db, opts.viewerId, rows.map((r) => Number(r.id)));
  return rows.map((r) => mapSummary(r, viewerMap.get(Number(r.id)) ?? null));
}

export async function getLotteryByRaceDayId(
  db: Db,
  raceDayId: number,
  opts: { viewerId?: string } = {},
): Promise<PublicLotterySummary | null> {
  if (!isPgId(raceDayId)) return null;
  const rows = await queryRows<SummaryRow>(
    db,
    sql`
      SELECT
        l.id, l.race_day_id, rd.slug AS race_day_slug, rd.on_date,
        rd.first_race_at, v.name_en AS venue_name_en, v.name_ja AS venue_name_ja,
        l.status, l.registration_opens_at, l.registration_closes_at,
        l.claim_window_hours, l.claim_ends_at, l.seed_commitment,
        (l.seed_revealed IS NOT NULL) AS has_proof, l.is_demo
      FROM lotteries l JOIN race_days rd ON rd.id = l.race_day_id JOIN venues v ON v.id = rd.venue_id
      WHERE l.race_day_id = ${raceDayId}
      LIMIT 1
    `,
  );
  const r = rows[0];
  if (!r) return null;
  const viewerMap = await fetchViewerEntries(db, opts.viewerId, [Number(r.id)]);
  return mapSummary(r, viewerMap.get(Number(r.id)) ?? null);
}
