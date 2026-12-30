import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import {
  buyableSeatConditionSql,
  countUserDayTickets,
  evaluateRaceDayOpen,
  getLimits,
  isBallotBlockingRegularSale,
  lockLotteryForShare,
  lockRaceDayForShare,
  lockUserForHoldWithMeta,
  type Result,
} from '@/modules/booking';
import { enqueueAdvanceWaitlistForPairs } from '@/modules/booking';
import { checkDemoWaitlistAction } from '@/modules/demo';
import type {
  JoinWaitlistError,
  JoinWaitlistInput,
  JoinWaitlistValue,
  LeaveWaitlistError,
  LeaveWaitlistInput,
} from './types';

const RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_JOINS_PER_MINUTE = 10;

class WaitlistRollback<E> extends Error {
  readonly payload: E;
  constructor(payload: E) {
    super('WAITLIST_ROLLBACK');
    this.payload = payload;
  }
}

function isWaitlistActiveUniqueViolation(err: unknown): boolean {
  let cur: unknown = err;
  while (cur && typeof cur === 'object') {
    const c = cur as { code?: unknown; constraint?: unknown; cause?: unknown };
    if (c.code === '23505' && c.constraint === 'waitlist_user_day_stand_active_unique') return true;
    cur = c.cause;
  }
  return false;
}

async function readClock(tdb: Db): Promise<Date> {
  const [row] = await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`);
  return new Date(row!.now);
}

async function checkJoinEligibility(
  tdb: Db,
  input: JoinWaitlistInput,
  userIsDemo: boolean,
  now: Date,
): Promise<{ venueId: number; currency: 'USD' | 'JPY' }> {
  const [standRow] = await queryRows<{ venue_id: number; currency: 'USD' | 'JPY' }>(
    tdb,
    sql`SELECT venue_id, currency FROM race_day_stands WHERE race_day_id = ${input.raceDayId} AND stand_id = ${input.standId}`,
  );
  if (!standRow) throw new WaitlistRollback<JoinWaitlistError>({ code: 'INVALID_SELECTION' });

  const sinceIso = new Date(now.getTime() - RATE_LIMIT_WINDOW_MS).toISOString();
  const [rateRow] = await queryRows<{ c: number }>(
    tdb,
    sql`SELECT count(*)::int AS c FROM waitlist_entries WHERE user_id = ${input.userId} AND created_at > ${sinceIso}::timestamptz`,
  );
  if (Number(rateRow?.c ?? 0) >= MAX_JOINS_PER_MINUTE) {
    throw new WaitlistRollback<JoinWaitlistError>({ code: 'TOO_MANY_REQUESTS' });
  }

  const existing = await queryRows<{ id: number }>(
    tdb,
    sql`
      SELECT id FROM waitlist_entries
      WHERE user_id = ${input.userId} AND race_day_id = ${input.raceDayId}
        AND stand_id = ${input.standId} AND status IN ('waiting', 'offered')
      LIMIT 1
    `,
  );
  if (existing.length > 0) throw new WaitlistRollback<JoinWaitlistError>({ code: 'ALREADY_JOINED' });

  const nowIso = now.toISOString();
  const [freeRow] = await queryRows<{ c: number }>(
    tdb,
    sql`
      SELECT count(s.id)::int AS c
      FROM seats s
      LEFT JOIN seat_claims sc ON sc.race_day_id = ${input.raceDayId} AND sc.seat_id = s.id
      WHERE s.stand_id = ${input.standId}
        AND ${buyableSeatConditionSql(sql`${input.raceDayId}`, sql`${nowIso}::timestamptz`)}
    `,
  );
  if (Number(freeRow?.c ?? 0) > 0) {
    const realmQueue = userIsDemo ? sql`` : sql`AND is_demo = false`;
    const [waitingRow] = await queryRows<{ found: number }>(
      tdb,
      sql`
        SELECT 1 AS found FROM waitlist_entries
        WHERE race_day_id = ${input.raceDayId} AND stand_id = ${input.standId}
          AND status = 'waiting' ${realmQueue}
        LIMIT 1
      `,
    );
    if (!waitingRow) throw new WaitlistRollback<JoinWaitlistError>({ code: 'SEATS_AVAILABLE' });
  }
  return { venueId: Number(standRow.venue_id), currency: standRow.currency };
}

async function runJoinWaitlistTx(tdb: Db, input: JoinWaitlistInput): Promise<JoinWaitlistValue> {
  // Canonical lock order: 1. race_days (SHARE) -> 3. lotteries (SHARE) -> 4. race_day_stands (UPDATE) -> 5. users (UPDATE)
  const day = await lockRaceDayForShare(tdb, input.raceDayId);
  const lottery = await lockLotteryForShare(tdb, input.raceDayId);
  await tdb.execute(
    sql`SELECT id FROM race_day_stands WHERE race_day_id = ${input.raceDayId} AND stand_id = ${input.standId} FOR UPDATE`,
  );
  const user = await lockUserForHoldWithMeta(tdb, input.userId);
  if (!user?.emailVerified) throw new WaitlistRollback<JoinWaitlistError>({ code: 'EMAIL_NOT_VERIFIED' });

  const now = await readClock(tdb);
  const limits = await getLimits(tdb);
  if (!day) throw new WaitlistRollback<JoinWaitlistError>({ code: 'INVALID_SELECTION' });
  if (input.quantity > limits.ticketsPerDay) {
    throw new WaitlistRollback<JoinWaitlistError>({ code: 'INVALID_SELECTION' });
  }
  if (evaluateRaceDayOpen(day, now, limits) !== 'OPEN') {
    throw new WaitlistRollback<JoinWaitlistError>({ code: 'SALES_CLOSED' });
  }
  if (isBallotBlockingRegularSale(lottery, now)) {
    throw new WaitlistRollback<JoinWaitlistError>({ code: 'BALLOT_ONLY' });
  }
  const { venueId, currency } = await checkJoinEligibility(tdb, input, user.isDemo, now);
  const have = await countUserDayTickets(tdb, input.userId, input.raceDayId, now);
  if (have + input.quantity > limits.ticketsPerDay) {
    throw new WaitlistRollback<JoinWaitlistError>({ code: 'LIMIT_EXCEEDED', limit: limits.ticketsPerDay, have });
  }

  const [inserted] = await queryRows<{ id: number }>(
    tdb,
    sql`
      INSERT INTO waitlist_entries (race_day_id, stand_id, venue_id, user_id, quantity, status, currency, is_demo, created_at)
      VALUES (${input.raceDayId}, ${input.standId}, ${venueId}, ${input.userId}, ${input.quantity}, 'waiting'::waitlist_status, ${currency}::currency, ${user.isDemo}, ${now.toISOString()}::timestamptz)
      RETURNING id
    `,
  );
  const entryId = Number(inserted!.id);
  const [posRow] = await queryRows<{ pos: number }>(
    tdb,
    sql`
      SELECT count(*)::int AS pos FROM waitlist_entries
      WHERE race_day_id = ${input.raceDayId} AND stand_id = ${input.standId}
        AND status = 'waiting' AND is_demo = ${user.isDemo} AND id <= ${entryId}
    `,
  );
  return { entryId, position: Number(posRow?.pos ?? 1) };
}

export async function joinWaitlist(
  db: Db,
  input: JoinWaitlistInput,
): Promise<Result<JoinWaitlistValue, JoinWaitlistError>> {
  if (
    !input.userId ||
    !isPgId(input.raceDayId) ||
    !isPgId(input.standId) ||
    !Number.isInteger(input.quantity) ||
    input.quantity < 1
  ) {
    return { ok: false, error: { code: 'INVALID_SELECTION' } };
  }
  try {
    const value = await db.transaction((tx) => runJoinWaitlistTx(tx as unknown as Db, input));
    return { ok: true, value };
  } catch (err) {
    if (err instanceof WaitlistRollback) return { ok: false, error: err.payload as JoinWaitlistError };
    if (isWaitlistActiveUniqueViolation(err)) return { ok: false, error: { code: 'ALREADY_JOINED' } };
    throw err;
  }
}

async function runLeaveWaitlistTx(
  tdb: Db,
  ref: { raceDayId: number; standId: number },
  input: LeaveWaitlistInput,
): Promise<void> {
  // Canonical lock order: 1. race_days (SHARE) -> 4. race_day_stands (UPDATE) -> 5. users (UPDATE) -> 9. seats -> 10. seat_claims -> 14. waitlist_entries
  await lockRaceDayForShare(tdb, ref.raceDayId);
  await tdb.execute(
    sql`SELECT id FROM race_day_stands WHERE race_day_id = ${ref.raceDayId} AND stand_id = ${ref.standId} FOR UPDATE`,
  );
  const user = await lockUserForHoldWithMeta(tdb, input.userId);
  if (!user) throw new WaitlistRollback<LeaveWaitlistError>('NOT_FOUND');

  const claimSeats = await queryRows<{ seat_id: number }>(
    tdb,
    sql`SELECT seat_id FROM seat_claims WHERE waitlist_entry_id = ${input.entryId} ORDER BY seat_id ASC`,
  );
  if (claimSeats.length > 0) {
    const seatList = sql.join(claimSeats.map((s) => sql`${Number(s.seat_id)}::int`), sql`, `);
    await tdb.execute(sql`SELECT id FROM seats WHERE id IN (${seatList}) ORDER BY id ASC FOR NO KEY UPDATE`);
    await tdb.execute(
      sql`SELECT race_day_id, seat_id FROM seat_claims WHERE waitlist_entry_id = ${input.entryId} ORDER BY race_day_id, seat_id FOR UPDATE`,
    );
  }
  const [entry] = await queryRows<{
    id: number; user_id: string | null; status: string; is_demo: boolean;
  }>(
    tdb,
    sql`SELECT id, user_id, status, is_demo FROM waitlist_entries WHERE id = ${input.entryId} FOR UPDATE`,
  );
  if (!entry || entry.user_id !== input.userId) {
    throw new WaitlistRollback<LeaveWaitlistError>('NOT_FOUND');
  }
  if (checkDemoWaitlistAction({ isDemo: user.isDemo }, 'leaveWaitlist', { targetIsDemo: entry.is_demo === true }) !== 'ALLOW') {
    throw new WaitlistRollback<LeaveWaitlistError>('FORBIDDEN');
  }
  if (entry.status !== 'waiting' && entry.status !== 'offered') {
    throw new WaitlistRollback<LeaveWaitlistError>('NOT_FOUND');
  }
  const now = await readClock(tdb);
  await tdb.execute(
    sql`DELETE FROM seat_claims WHERE waitlist_entry_id = ${input.entryId} AND state = 'waitlist_held'`,
  );
  await tdb.execute(
    sql`UPDATE waitlist_entries SET status = 'cancelled'::waitlist_status, resolved_at = ${now.toISOString()}::timestamptz WHERE id = ${input.entryId}`,
  );
  await enqueueAdvanceWaitlistForPairs(tdb, [ref], {
    reason: 'leave',
    refId: input.entryId,
    isDemo: entry.is_demo === true,
  });
}

export async function leaveWaitlist(
  db: Db,
  input: LeaveWaitlistInput,
): Promise<Result<void, LeaveWaitlistError>> {
  if (!input.userId || !isPgId(input.entryId)) return { ok: false, error: 'NOT_FOUND' };
  const [ref] = await queryRows<{ race_day_id: number; stand_id: number; user_id: string | null }>(
    db,
    sql`SELECT race_day_id, stand_id, user_id FROM waitlist_entries WHERE id = ${input.entryId}`,
  );
  if (!ref || ref.user_id !== input.userId) return { ok: false, error: 'NOT_FOUND' };
  try {
    await db.transaction((tx) =>
      runLeaveWaitlistTx(
        tx as unknown as Db,
        { raceDayId: Number(ref.race_day_id), standId: Number(ref.stand_id) },
        input,
      ),
    );
    return { ok: true, value: undefined };
  } catch (err) {
    if (err instanceof WaitlistRollback) return { ok: false, error: err.payload as LeaveWaitlistError };
    throw err;
  }
}
