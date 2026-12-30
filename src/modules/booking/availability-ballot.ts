import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { lotteries } from '@/db/schema';
import type { RaceDayAvailabilityBallot, StandCode } from './types';

async function loadViewerBallotEntry(
  db: Db,
  lotteryId: number,
  viewerId?: string,
): Promise<RaceDayAvailabilityBallot['viewerEntry']> {
  if (!viewerId) return null;
  const entryRows = await queryRows<{
    id: number;
    stand_id: number;
    stand_code: StandCode;
    quantity: number;
    status: NonNullable<RaceDayAvailabilityBallot['viewerEntry']>['status'];
    claim_expires_at: Date | string | null;
  }>(
    db,
    sql`
      SELECT le.id, le.stand_id, st.code AS stand_code, le.quantity, le.status, le.claim_expires_at
      FROM lottery_entries le
      JOIN stands st ON st.id = le.stand_id
      WHERE le.lottery_id = ${lotteryId}
        AND le.user_id = ${viewerId}
        AND le.status NOT IN ('withdrawn', 'cancelled')
      ORDER BY le.id DESC
      LIMIT 1
    `,
  );
  const entry = entryRows[0];
  if (!entry) return null;
  return {
    id: Number(entry.id),
    standId: Number(entry.stand_id),
    standCode: entry.stand_code,
    quantity: Number(entry.quantity),
    status: entry.status,
    claimExpiresAt: entry.claim_expires_at ? new Date(entry.claim_expires_at).toISOString() : null,
  };
}

export async function loadAvailabilityBallot(
  db: Db,
  raceDayId: number,
  viewerId?: string,
): Promise<RaceDayAvailabilityBallot | null> {
  const [lottery] = await db
    .select({
      id: lotteries.id,
      status: lotteries.status,
      registrationOpensAt: lotteries.registrationOpensAt,
      registrationClosesAt: lotteries.registrationClosesAt,
      claimEndsAt: lotteries.claimEndsAt,
      seedCommitment: lotteries.seedCommitment,
    })
    .from(lotteries)
    .where(eq(lotteries.raceDayId, raceDayId));
  if (!lottery) return null;

  const viewerEntry = await loadViewerBallotEntry(db, lottery.id, viewerId);
  return {
    id: lottery.id,
    status: lottery.status,
    registrationOpensAt: lottery.registrationOpensAt.toISOString(),
    registrationClosesAt: lottery.registrationClosesAt.toISOString(),
    claimEndsAt: lottery.claimEndsAt ? lottery.claimEndsAt.toISOString() : null,
    seedCommitment: lottery.seedCommitment,
    viewerEntry,
  };
}
