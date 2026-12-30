import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import type { StandCode } from '@/modules/booking';
import type { BallotProof, BallotProofEntry, BallotProofStand, LotteryStatus } from './types';

export { getLotteryByRaceDayId, getPublicLotteryList } from './public-queries';

async function loadProofStands(
  db: Db,
  standCapacities: Record<string, number>,
): Promise<BallotProofStand[]> {
  const capEntries = Object.entries(standCapacities);
  const standIds = capEntries.map(([k]) => Number(k)).filter((id) => isPgId(id));
  const standCodeMap = new Map<number, StandCode>();
  if (standIds.length > 0) {
    const idList = sql.join(standIds.map((id) => sql`${id}::int`), sql`, `);
    const standRows = await queryRows<{ id: number; code: StandCode }>(
      db,
      sql`SELECT id, code FROM stands WHERE id IN (${idList})`,
    );
    for (const s of standRows) standCodeMap.set(Number(s.id), s.code);
  }
  return capEntries
    .map(([k, cap]) => {
      const standId = Number(k);
      const standCode = standCodeMap.get(standId);
      return standCode ? { standId, standCode, standCapacity: Number(cap) } : null;
    })
    .filter((s): s is BallotProofStand => s !== null)
    .sort((a, b) => a.standId - b.standId);
}

async function loadProofEntries(db: Db, lotteryId: number): Promise<BallotProofEntry[]> {
  const entryRows = await queryRows<{
    id: number; stand_id: number; stand_code: StandCode; quantity: number;
    created_at: Date | string; draw_rank: string; claim_expires_at: Date | string | null;
  }>(
    db,
    sql`
      SELECT le.id, le.stand_id, st.code AS stand_code, le.quantity, le.created_at, le.draw_rank, le.claim_expires_at
      FROM lottery_entries le JOIN stands st ON st.id = le.stand_id
      WHERE le.lottery_id = ${lotteryId} AND le.draw_rank IS NOT NULL
      ORDER BY le.id ASC
    `,
  );
  // Derive result from claim_expires_at !== null so later status transitions never break proof.
  return entryRows.map((e) => ({
    entryId: Number(e.id),
    standId: Number(e.stand_id),
    standCode: e.stand_code,
    quantity: Number(e.quantity),
    createdAtMs: new Date(e.created_at).getTime(),
    drawRank: e.draw_rank,
    result: e.claim_expires_at !== null ? 'won' : 'lost',
  }));
}

export async function getBallotProof(db: Db, lotteryId: number): Promise<BallotProof | null> {
  if (!isPgId(lotteryId)) return null;
  // Never select seed_secret_ciphertext, drawn_by_actor_id, user_id, or order_id.
  const rows = await queryRows<{
    id: number; race_day_id: number; race_day_slug: string; status: LotteryStatus;
    seed_commitment: string; seed_revealed: string | null; entries_digest: string | null;
    stand_capacities: Record<string, number> | null; drawn_at: Date | string | null; claim_ends_at: Date | string | null;
  }>(
    db,
    sql`
      SELECT
        l.id, l.race_day_id, rd.slug AS race_day_slug, l.status,
        l.seed_commitment, l.seed_revealed, l.entries_digest,
        l.stand_capacities, l.drawn_at, l.claim_ends_at
      FROM lotteries l JOIN race_days rd ON rd.id = l.race_day_id
      WHERE l.id = ${lotteryId}
        AND l.seed_revealed IS NOT NULL
        AND l.entries_digest IS NOT NULL
        AND l.stand_capacities IS NOT NULL
        AND l.drawn_at IS NOT NULL
    `,
  );
  const lottery = rows[0];
  if (!lottery || !lottery.seed_revealed || !lottery.entries_digest || !lottery.drawn_at || !lottery.stand_capacities) {
    return null;
  }
  if (lottery.status !== 'claim_window' && lottery.status !== 'completed' && lottery.status !== 'cancelled') {
    return null;
  }
  const [stands, entries] = await Promise.all([
    loadProofStands(db, lottery.stand_capacities),
    loadProofEntries(db, lotteryId),
  ]);
  return {
    lotteryId: Number(lottery.id),
    raceDayId: Number(lottery.race_day_id),
    raceDaySlug: lottery.race_day_slug,
    status: lottery.status,
    seedCommitment: lottery.seed_commitment,
    seedRevealed: lottery.seed_revealed,
    entriesDigest: lottery.entries_digest,
    drawnAt: new Date(lottery.drawn_at).toISOString(),
    claimEndsAt: lottery.claim_ends_at ? new Date(lottery.claim_ends_at).toISOString() : null,
    stands,
    entries,
  };
}
