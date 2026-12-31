import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import { requireActor } from '@/modules/access';
import type { StandCode } from '@/modules/booking';
import type { Result, Viewer } from '@/modules/identity';
import { drawableSeatConditionSql } from './drawable-seats';
import type { AdminLotteryDetail, AdminLotteryStandStat, LotteryStatus } from './types';

async function loadStandCapacities(
  db: Db,
  raceDayId: number,
  snapshotted: Record<string, number> | null,
) {
  if (snapshotted !== null) {
    const stands = await queryRows<{ stand_id: number; stand_code: StandCode }>(
      db,
      sql`
        SELECT rds.stand_id, st.code AS stand_code
        FROM race_day_stands rds
        JOIN stands st ON st.id = rds.stand_id
        WHERE rds.race_day_id = ${raceDayId}
        ORDER BY CASE st.code WHEN 'bend' THEN 1 WHEN 'main' THEN 2 WHEN 'finish' THEN 3 ELSE 4 END
      `,
    );
    return stands.map((r) => ({
      stand_id: r.stand_id,
      stand_code: r.stand_code,
      capacity: Number(snapshotted[String(r.stand_id)] ?? 0),
    }));
  }
  const drawable = drawableSeatConditionSql(sql`${raceDayId}::int`, sql`clock_timestamp()`);
  return queryRows<{ stand_id: number; stand_code: StandCode; capacity: number }>(
    db,
    sql`
      SELECT rds.stand_id, st.code AS stand_code,
        count(s.id) FILTER (WHERE s.id IS NOT NULL AND ${drawable})::int AS capacity
      FROM race_day_stands rds
      JOIN stands st ON st.id = rds.stand_id
      LEFT JOIN seats s ON s.stand_id = rds.stand_id
      WHERE rds.race_day_id = ${raceDayId}
      GROUP BY rds.stand_id, st.code
      ORDER BY CASE st.code WHEN 'bend' THEN 1 WHEN 'main' THEN 2 WHEN 'finish' THEN 3 ELSE 4 END
    `,
  );
}

async function loadStandEntryStats(db: Db, lotteryId: number) {
  const rows = await queryRows<{
    stand_id: number;
    entry_count: number;
    requested_tickets: number;
    winner_count: number;
    winning_tickets: number;
  }>(
    db,
    sql`
      SELECT
        stand_id,
        count(*) FILTER (WHERE status NOT IN ('withdrawn', 'cancelled'))::int AS entry_count,
        COALESCE(sum(quantity) FILTER (WHERE status NOT IN ('withdrawn', 'cancelled')), 0)::int AS requested_tickets,
        count(*) FILTER (WHERE status IN ('won', 'claimed', 'expired'))::int AS winner_count,
        COALESCE(sum(quantity) FILTER (WHERE status IN ('won', 'claimed', 'expired')), 0)::int AS winning_tickets
      FROM lottery_entries
      WHERE lottery_id = ${lotteryId}
      GROUP BY stand_id
    `,
  );
  return new Map(rows.map((r) => [Number(r.stand_id), r]));
}

export async function getAdminLotteryDetail(
  db: Db,
  actor: Viewer | null,
  raceDayId: number,
): Promise<Result<AdminLotteryDetail | null, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;
  if (!isPgId(raceDayId)) return { ok: true, value: null };

  // Never select seed_secret_ciphertext.
  const rows = await queryRows<{
    id: number; race_day_id: number; status: LotteryStatus;
    registration_opens_at: Date | string; registration_closes_at: Date | string;
    claim_window_hours: number; claim_ends_at: Date | string | null;
    seed_commitment: string; seed_revealed: string | null;
    entries_digest: string | null; stand_capacities: Record<string, number> | null;
    drawn_at: Date | string | null; is_demo: boolean;
  }>(
    db,
    sql`
      SELECT id, race_day_id, status, registration_opens_at, registration_closes_at,
        claim_window_hours, claim_ends_at, seed_commitment, seed_revealed,
        entries_digest, stand_capacities, drawn_at, is_demo
      FROM lotteries WHERE race_day_id = ${raceDayId}
    `,
  );
  const lottery = rows[0];
  if (!lottery) return { ok: true, value: null };
  if (auth.value.isDemo && !lottery.is_demo) return { ok: false, error: 'FORBIDDEN' };

  const [caps, byStand] = await Promise.all([
    loadStandCapacities(db, raceDayId, lottery.stand_capacities),
    loadStandEntryStats(db, Number(lottery.id)),
  ]);
  const stands: AdminLotteryStandStat[] = caps.map((r) => {
    const sid = Number(r.stand_id);
    const e = byStand.get(sid);
    return {
      standId: sid, standCode: r.stand_code, capacity: Number(r.capacity),
      entryCount: Number(e?.entry_count ?? 0), requestedTickets: Number(e?.requested_tickets ?? 0),
      winnerCount: Number(e?.winner_count ?? 0), winningTickets: Number(e?.winning_tickets ?? 0),
    };
  });
  return {
    ok: true,
    value: {
      id: Number(lottery.id), raceDayId: Number(lottery.race_day_id), status: lottery.status,
      registrationOpensAt: new Date(lottery.registration_opens_at),
      registrationClosesAt: new Date(lottery.registration_closes_at),
      claimWindowHours: Number(lottery.claim_window_hours),
      claimEndsAt: lottery.claim_ends_at ? new Date(lottery.claim_ends_at) : null,
      seedCommitment: lottery.seed_commitment, seedRevealed: lottery.seed_revealed,
      entriesDigest: lottery.entries_digest, drawnAt: lottery.drawn_at ? new Date(lottery.drawn_at) : null,
      isDemo: Boolean(lottery.is_demo),
      totalEntries: stands.reduce((s, st) => s + st.entryCount, 0),
      totalRequestedTickets: stands.reduce((s, st) => s + st.requestedTickets, 0),
      stands,
    },
  };
}
