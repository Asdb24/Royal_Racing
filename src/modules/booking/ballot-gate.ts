import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';

export type BallotGateStatus =
  | 'scheduled'
  | 'open'
  | 'claim_window'
  | 'completed'
  | 'cancelled';

export interface LockedLotteryRow {
  id: number;
  raceDayId: number;
  status: BallotGateStatus;
  registrationOpensAt: Date;
  registrationClosesAt: Date;
  claimEndsAt: Date | null;
  seedCommitment: string;
  isDemo: boolean;
}

export async function lockLotteryForShare(
  tx: Db,
  raceDayId: number,
): Promise<LockedLotteryRow | null> {
  const rows = await queryRows<{
    id: number;
    race_day_id: number;
    status: BallotGateStatus;
    registration_opens_at: Date | string;
    registration_closes_at: Date | string;
    claim_ends_at: Date | string | null;
    seed_commitment: string;
    is_demo: boolean;
  }>(
    tx,
    sql`
      SELECT
        id, race_day_id, status, registration_opens_at,
        registration_closes_at, claim_ends_at, seed_commitment, is_demo
      FROM lotteries
      WHERE race_day_id = ${raceDayId}
      FOR SHARE
    `,
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: Number(row.id),
    raceDayId: Number(row.race_day_id),
    status: row.status,
    registrationOpensAt: new Date(row.registration_opens_at),
    registrationClosesAt: new Date(row.registration_closes_at),
    claimEndsAt: row.claim_ends_at ? new Date(row.claim_ends_at) : null,
    seedCommitment: row.seed_commitment,
    isDemo: Boolean(row.is_demo),
  };
}

export async function lockLotteriesForShare(
  tx: Db,
  raceDayIds: readonly number[],
): Promise<LockedLotteryRow[]> {
  const unique = [...new Set(raceDayIds)].sort((a, b) => a - b);
  if (unique.length === 0) return [];
  const idList = sql.join(unique.map((id) => sql`${id}::int`), sql`, `);
  const rows = await queryRows<{
    id: number;
    race_day_id: number;
    status: BallotGateStatus;
    registration_opens_at: Date | string;
    registration_closes_at: Date | string;
    claim_ends_at: Date | string | null;
    seed_commitment: string;
    is_demo: boolean;
  }>(
    tx,
    sql`
      SELECT
        id, race_day_id, status, registration_opens_at,
        registration_closes_at, claim_ends_at, seed_commitment, is_demo
      FROM lotteries
      WHERE race_day_id IN (${idList})
      ORDER BY id ASC
      FOR SHARE
    `,
  );
  return rows.map((row) => ({
    id: Number(row.id),
    raceDayId: Number(row.race_day_id),
    status: row.status,
    registrationOpensAt: new Date(row.registration_opens_at),
    registrationClosesAt: new Date(row.registration_closes_at),
    claimEndsAt: row.claim_ends_at ? new Date(row.claim_ends_at) : null,
    seedCommitment: row.seed_commitment,
    isDemo: Boolean(row.is_demo),
  }));
}

export function isBallotBlockingRegularSale(
  lottery: Pick<LockedLotteryRow, 'status' | 'claimEndsAt'> | null,
  now: Date,
): boolean {
  if (!lottery) return false;
  if (lottery.status === 'scheduled' || lottery.status === 'open') return true;
  if (lottery.status === 'claim_window') {
    return lottery.claimEndsAt !== null && lottery.claimEndsAt.getTime() > now.getTime();
  }
  return false;
}
