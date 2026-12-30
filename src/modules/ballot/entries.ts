import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import { evaluateRaceDayOpen, getLimits, lockLotteryForShare, lockRaceDayForShare, type Result } from '@/modules/booking';
import type {
  SubmitBallotEntryInput,
  SubmitBallotEntryResult,
  SubmitBallotError,
  WithdrawBallotEntryInput,
  WithdrawBallotError,
} from './types';

export { getUserBallotEntry, listUserBallotEntries } from './entry-queries';

const ENTRY_RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_ENTRIES_PER_MINUTE = 10;

class BallotEntryRollback<E> extends Error {
  readonly payload: E;
  constructor(payload: E) {
    super('BALLOT_ENTRY_ROLLBACK');
    this.payload = payload;
  }
}

function isEntryUniqueViolation(err: unknown): boolean {
  let cur: unknown = err;
  while (cur && typeof cur === 'object') {
    const c = cur as { code?: unknown; constraint?: unknown; cause?: unknown };
    if (c.code === '23505' && c.constraint === 'lottery_entries_one_per_user_unique') return true;
    cur = c.cause;
  }
  return false;
}

async function lockSubmitContext(tdb: Db, raceDayId: number, input: SubmitBallotEntryInput) {
  // Canonical lock order: race_days (1) -> lotteries (3) -> users (5) -> lottery_entries (15)
  const day = await lockRaceDayForShare(tdb, raceDayId);
  const lottery = await lockLotteryForShare(tdb, raceDayId);
  const userRows = await queryRows<{ email_verified: boolean; is_demo: boolean }>(
    tdb, sql`SELECT email_verified, is_demo FROM users WHERE id = ${input.userId} FOR UPDATE`,
  );
  const user = userRows[0];
  if (!user) throw new BallotEntryRollback<SubmitBallotError>('UNAUTHENTICATED');
  if (!user.email_verified) throw new BallotEntryRollback<SubmitBallotError>('EMAIL_NOT_VERIFIED');
  if (!day || !lottery || lottery.id !== input.lotteryId) throw new BallotEntryRollback<SubmitBallotError>('NOT_FOUND');
  if (Boolean(user.is_demo) !== Boolean(lottery.isDemo)) throw new BallotEntryRollback<SubmitBallotError>('FORBIDDEN');
  return { day, lottery, userIsDemo: Boolean(user.is_demo) };
}

async function runSubmitBallotEntryTx(
  tdb: Db, raceDayId: number, input: SubmitBallotEntryInput,
): Promise<SubmitBallotEntryResult> {
  const { day, lottery, userIsDemo } = await lockSubmitContext(tdb, raceDayId, input);
  const now = new Date((await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`))[0]!.now);
  const limits = await getLimits(tdb);
  if (input.quantity < 1 || input.quantity > limits.ticketsPerDay) throw new BallotEntryRollback<SubmitBallotError>('INVALID_QUANTITY');
  const openStatus = lottery.status === 'scheduled' || lottery.status === 'open';
  if (evaluateRaceDayOpen(day, now, limits) !== 'OPEN' || !openStatus || now.getTime() < lottery.registrationOpensAt.getTime() || now.getTime() >= lottery.registrationClosesAt.getTime()) {
    throw new BallotEntryRollback<SubmitBallotError>('NOT_OPEN');
  }
  const standRow = (await queryRows<{ venue_id: number }>(
    tdb, sql`SELECT venue_id FROM race_day_stands WHERE race_day_id = ${raceDayId} AND stand_id = ${input.standId}`,
  ))[0];
  if (!standRow) throw new BallotEntryRollback<SubmitBallotError>('INVALID_STAND');
  const sinceIso = new Date(now.getTime() - ENTRY_RATE_LIMIT_WINDOW_MS).toISOString();
  const [rateRow] = await queryRows<{ c: number }>(
    tdb, sql`SELECT count(*)::int AS c FROM lottery_entries WHERE user_id = ${input.userId} AND created_at > ${sinceIso}::timestamptz`,
  );
  if (Number(rateRow?.c ?? 0) >= MAX_ENTRIES_PER_MINUTE) throw new BallotEntryRollback<SubmitBallotError>('TOO_MANY_REQUESTS');
  const [existing] = await queryRows<{ id: number }>(
    tdb, sql`SELECT id FROM lottery_entries WHERE lottery_id = ${input.lotteryId} AND user_id = ${input.userId} AND status NOT IN ('withdrawn', 'cancelled') LIMIT 1`,
  );
  if (existing) throw new BallotEntryRollback<SubmitBallotError>('ALREADY_ENTERED');
  const [inserted] = await queryRows<{ id: number; created_at: Date | string }>(
    tdb,
    sql`
      INSERT INTO lottery_entries (lottery_id, race_day_id, stand_id, venue_id, user_id, quantity, is_demo, created_at)
      VALUES (${input.lotteryId}, ${raceDayId}, ${input.standId}, ${Number(standRow.venue_id)}, ${input.userId}, ${input.quantity}, ${userIsDemo}, date_trunc('milliseconds', clock_timestamp()))
      RETURNING id, created_at
    `,
  );
  return { entryId: Number(inserted!.id), standId: input.standId, quantity: input.quantity, createdAt: new Date(inserted!.created_at) };
}

export async function submitBallotEntry(
  db: Db, input: SubmitBallotEntryInput,
): Promise<Result<SubmitBallotEntryResult, SubmitBallotError>> {
  if (!input.userId) return { ok: false, error: 'UNAUTHENTICATED' };
  if (!isPgId(input.lotteryId)) return { ok: false, error: 'NOT_FOUND' };
  if (!isPgId(input.standId)) return { ok: false, error: 'INVALID_STAND' };
  if (!Number.isInteger(input.quantity) || input.quantity < 1) return { ok: false, error: 'INVALID_QUANTITY' };
  const ref = (await queryRows<{ race_day_id: number }>(db, sql`SELECT race_day_id FROM lotteries WHERE id = ${input.lotteryId}`))[0];
  if (!ref) return { ok: false, error: 'NOT_FOUND' };
  try {
    const value = await db.transaction((tx) => runSubmitBallotEntryTx(tx as unknown as Db, Number(ref.race_day_id), input));
    return { ok: true, value };
  } catch (err) {
    if (err instanceof BallotEntryRollback) return { ok: false, error: err.payload as SubmitBallotError };
    if (isEntryUniqueViolation(err)) return { ok: false, error: 'ALREADY_ENTERED' };
    throw err;
  }
}

async function runWithdrawTx(tdb: Db, ref: { race_day_id: number; lottery_id: number }, input: WithdrawBallotEntryInput): Promise<void> {
  // Canonical lock order: race_days (1) -> lotteries (3) -> users (5) -> lottery_entries (15)
  await lockRaceDayForShare(tdb, ref.race_day_id);
  const lottery = await lockLotteryForShare(tdb, ref.race_day_id);
  await tdb.execute(sql`SELECT id FROM users WHERE id = ${input.userId} FOR UPDATE`);
  const entry = (await queryRows<{ id: number; user_id: string | null; lottery_id: number; status: string }>(
    tdb, sql`SELECT id, user_id, lottery_id, status FROM lottery_entries WHERE id = ${input.entryId} FOR UPDATE`,
  ))[0];
  if (!entry || entry.user_id !== input.userId || Number(entry.lottery_id) !== ref.lottery_id) throw new BallotEntryRollback<WithdrawBallotError>('NOT_FOUND');
  const now = new Date((await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`))[0]!.now);
  if (!lottery || (lottery.status !== 'scheduled' && lottery.status !== 'open') || now.getTime() >= lottery.registrationClosesAt.getTime()) {
    throw new BallotEntryRollback<WithdrawBallotError>('REGISTRATION_CLOSED');
  }
  if (entry.status !== 'submitted') throw new BallotEntryRollback<WithdrawBallotError>('INVALID_STATUS');
  await tdb.execute(sql`UPDATE lottery_entries SET status = 'withdrawn'::lottery_entry_status, resolved_at = ${now.toISOString()}::timestamptz WHERE id = ${input.entryId}`);
}

export async function withdrawBallotEntry(
  db: Db, input: WithdrawBallotEntryInput,
): Promise<Result<void, WithdrawBallotError>> {
  if (!input.userId || !isPgId(input.entryId)) return { ok: false, error: 'NOT_FOUND' };
  const ref = (await queryRows<{ race_day_id: number; lottery_id: number; user_id: string | null }>(
    db, sql`SELECT race_day_id, lottery_id, user_id FROM lottery_entries WHERE id = ${input.entryId}`,
  ))[0];
  if (!ref || ref.user_id !== input.userId) return { ok: false, error: 'NOT_FOUND' };
  try {
    await db.transaction((tx) => runWithdrawTx(tx as unknown as Db, { race_day_id: Number(ref.race_day_id), lottery_id: Number(ref.lottery_id) }, input));
    return { ok: true, value: undefined };
  } catch (err) {
    if (err instanceof BallotEntryRollback) return { ok: false, error: err.payload as WithdrawBallotError };
    throw err;
  }
}
