import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { raceDayStands, stands } from '@/db/schema';
import type { Currency } from './types';

const RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_ORDERS_PER_MINUTE = 20;

export async function checkOrderRateLimit(tx: Db, userId: string, now: Date): Promise<boolean> {
  const since = new Date(now.getTime() - RATE_LIMIT_WINDOW_MS);
  const rows = await queryRows<{ c: number }>(
    tx,
    sql`
      SELECT count(*)::int AS c
      FROM orders
      WHERE user_id = ${userId} AND created_at > ${since.toISOString()}::timestamptz
    `,
  );
  return Number(rows[0]!.c) < MAX_ORDERS_PER_MINUTE;
}

/** Tickets a visitor owns or is holding for one race day, resale holds included. */
export function userDayTicketCountSql(userId: SQL, raceDayId: SQL, now: SQL): SQL {
  return sql`(
    (SELECT count(*)::int FROM seat_claims sc
      WHERE sc.user_id = ${userId}
        AND sc.race_day_id = ${raceDayId}
        AND (sc.state = 'sold' OR sc.expires_at > ${now}))
    +
    (SELECT count(*)::int FROM resale_listings rl
      JOIN orders o ON o.id = rl.held_by_order_id
      WHERE o.user_id = ${userId}
        AND rl.race_day_id = ${raceDayId}
        AND rl.status = 'held'
        AND rl.hold_expires_at > ${now}
        AND o.status = 'pending')
  )`;
}

export async function countUserDayTickets(
  tx: Db,
  userId: string,
  raceDayId: number,
  now: Date,
): Promise<number> {
  const rows = await queryRows<{ c: number }>(
    tx,
    sql`SELECT ${userDayTicketCountSql(sql`${userId}`, sql`${raceDayId}`, sql`${now.toISOString()}::timestamptz`)} AS c`,
  );
  return Number(rows[0]!.c);
}

export async function loadStandPrices(
  tx: Db,
  raceDayId: number,
  standIds: readonly number[],
): Promise<Map<number, { priceMinor: number; currency: Currency; kind: 'reserved' | 'general' }>> {
  const uniqueStandIds = [...new Set(standIds)];
  const rows = await tx
    .select({
      standId: raceDayStands.standId,
      priceMinor: raceDayStands.priceMinor,
      currency: raceDayStands.currency,
      kind: stands.kind,
    })
    .from(raceDayStands)
    .innerJoin(stands, eq(raceDayStands.standId, stands.id))
    .where(and(eq(raceDayStands.raceDayId, raceDayId), inArray(raceDayStands.standId, uniqueStandIds)));
  return new Map(rows.map((r) => [r.standId, r]));
}
