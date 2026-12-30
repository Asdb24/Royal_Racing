import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { buyableSeatConditionSql } from '@/modules/booking';
import { enqueue } from '@/modules/outbox';
import type { AdvanceStoppedReason } from './types';

export class CandidateRollback extends Error {
  readonly reason: AdvanceStoppedReason;
  constructor(reason: AdvanceStoppedReason) {
    super(reason);
    this.reason = reason;
  }
}

export async function countBuyableFreeSeats(
  tdb: Db,
  raceDayId: number,
  standId: number,
  now: Date,
): Promise<number> {
  const nowSql = sql`${now.toISOString()}::timestamptz`;
  const [row] = await queryRows<{ c: number }>(
    tdb,
    sql`
      SELECT count(s.id)::int AS c
      FROM seats s
      LEFT JOIN seat_claims sc ON sc.race_day_id = ${raceDayId} AND sc.seat_id = s.id
      WHERE s.stand_id = ${standId}
        AND ${buyableSeatConditionSql(sql`${raceDayId}`, nowSql)}
    `,
  );
  return Number(row?.c ?? 0);
}

export async function writeOfferClaimsAndEntry(
  tdb: Db,
  ctx: {
    raceDayId: number;
    headId: number;
    headQuantity: number;
    userId: string;
    priceMinor: number;
    offerMinutes: number;
  },
  seatIds: readonly number[],
  includesWheelchairSeats: boolean,
  now: Date,
  offerExpiresAt: Date,
): Promise<void> {
  const nowIso = now.toISOString();
  const expIso = offerExpiresAt.toISOString();
  const valuesSql = sql.join(
    seatIds.map(
      (seatId) =>
        sql`(${ctx.raceDayId}::int, ${seatId}::int, ${ctx.userId}::text, NULL::int, ${ctx.headId}::int, 'waitlist_held'::seat_claim_state, ${expIso}::timestamptz)`,
    ),
    sql`, `,
  );
  const claimed = await queryRows<{ seat_id: number }>(
    tdb,
    sql`
      INSERT INTO seat_claims (race_day_id, seat_id, user_id, order_id, waitlist_entry_id, state, expires_at)
      VALUES ${valuesSql}
      ON CONFLICT (race_day_id, seat_id) DO UPDATE SET
        user_id = EXCLUDED.user_id,
        order_id = NULL,
        waitlist_entry_id = EXCLUDED.waitlist_entry_id,
        state = 'waitlist_held',
        expires_at = EXCLUDED.expires_at
      WHERE seat_claims.state = 'held'
        AND seat_claims.expires_at <= ${nowIso}::timestamptz
      RETURNING seat_id
    `,
  );
  if (claimed.length < ctx.headQuantity) throw new CandidateRollback('no_free_seats');
  const updated = await queryRows<{ id: number }>(
    tdb,
    sql`
      UPDATE waitlist_entries
      SET status = 'offered'::waitlist_status,
          offered_price_minor = ${ctx.priceMinor},
          offer_expires_at = ${expIso}::timestamptz
      WHERE id = ${ctx.headId} AND status = 'waiting'
      RETURNING id
    `,
  );
  if (updated.length === 0) throw new CandidateRollback('empty_queue');
  await enqueue(tdb, {
    kind: 'waitlist_offer_mail',
    payload: { entryId: ctx.headId, includesWheelchairSeats, minutes: ctx.offerMinutes },
    dedupeKey: `waitlist_offer_mail:${ctx.headId}`,
  });
}