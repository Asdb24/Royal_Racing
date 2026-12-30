import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import type { StandCode } from '@/modules/booking';
import type { LotteryEntryStatus, LotteryStatus, UserBallotEntrySummary } from './types';

interface EntryRow {
  entry_id: number;
  lottery_id: number;
  race_day_id: number;
  race_day_slug: string;
  on_date: string;
  venue_name_en: string;
  venue_name_ja: string | null;
  stand_id: number;
  stand_code: StandCode;
  quantity: number;
  status: LotteryEntryStatus;
  lottery_status: LotteryStatus;
  registration_closes_at: Date | string;
  claim_expires_at: Date | string | null;
  created_at: Date | string;
  resolved_at: Date | string | null;
}

function mapEntryRow(r: EntryRow): UserBallotEntrySummary {
  return {
    entryId: Number(r.entry_id),
    lotteryId: Number(r.lottery_id),
    raceDayId: Number(r.race_day_id),
    raceDaySlug: r.race_day_slug,
    onDate: r.on_date,
    venueNameEn: r.venue_name_en,
    venueNameJa: r.venue_name_ja,
    standId: Number(r.stand_id),
    standCode: r.stand_code,
    quantity: Number(r.quantity),
    status: r.status,
    lotteryStatus: r.lottery_status,
    registrationClosesAt: new Date(r.registration_closes_at),
    claimExpiresAt: r.claim_expires_at ? new Date(r.claim_expires_at) : null,
    createdAt: new Date(r.created_at),
    resolvedAt: r.resolved_at ? new Date(r.resolved_at) : null,
  };
}

export async function getUserBallotEntry(
  db: Db,
  input: { userId: string; lotteryId: number },
): Promise<UserBallotEntrySummary | null> {
  if (!input.userId || !isPgId(input.lotteryId)) return null;
  const rows = await queryRows<EntryRow>(
    db,
    sql`
      SELECT
        le.id AS entry_id, le.lottery_id, le.race_day_id, rd.slug AS race_day_slug,
        rd.on_date, v.name_en AS venue_name_en, v.name_ja AS venue_name_ja, le.stand_id,
        st.code AS stand_code, le.quantity, le.status, l.status AS lottery_status,
        l.registration_closes_at, le.claim_expires_at, le.created_at, le.resolved_at
      FROM lottery_entries le
      JOIN lotteries l ON l.id = le.lottery_id
      JOIN race_days rd ON rd.id = le.race_day_id
      JOIN venues v ON v.id = rd.venue_id
      JOIN stands st ON st.id = le.stand_id
      WHERE le.lottery_id = ${input.lotteryId} AND le.user_id = ${input.userId}
        AND le.status NOT IN ('withdrawn', 'cancelled')
      ORDER BY le.id DESC LIMIT 1
    `,
  );
  return rows[0] ? mapEntryRow(rows[0]) : null;
}

export async function listUserBallotEntries(
  db: Db,
  userId: string,
): Promise<UserBallotEntrySummary[]> {
  if (!userId) return [];
  const rows = await queryRows<EntryRow>(
    db,
    sql`
      SELECT
        le.id AS entry_id, le.lottery_id, le.race_day_id, rd.slug AS race_day_slug,
        rd.on_date, v.name_en AS venue_name_en, v.name_ja AS venue_name_ja, le.stand_id,
        st.code AS stand_code, le.quantity, le.status, l.status AS lottery_status,
        l.registration_closes_at, le.claim_expires_at, le.created_at, le.resolved_at
      FROM lottery_entries le
      JOIN lotteries l ON l.id = le.lottery_id
      JOIN race_days rd ON rd.id = le.race_day_id
      JOIN venues v ON v.id = rd.venue_id
      JOIN stands st ON st.id = le.stand_id
      WHERE le.user_id = ${userId}
      ORDER BY le.created_at DESC, le.id DESC
    `,
  );
  return rows.map(mapEntryRow);
}
