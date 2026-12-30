import { and, eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { outbox } from '@/db/schema';
import { sanitizeErrorMessage } from './sanitize-error';
import type { OutboxHandlers, OutboxKind, RunOutboxOptions, RunOutboxResult } from './types';

export const OUTBOX_MAX_ATTEMPTS = 8;
export const OUTBOX_LEASE_MINUTES = 5;
const DEFAULT_LIMIT = 20;
const RETRY_DELAY_MINUTES = [1, 5, 30, 120] as const;

export function retryDelayMinutesForAttempt(attemptNumber: number): number {
  const index = Math.max(0, Math.min(attemptNumber - 1, RETRY_DELAY_MINUTES.length - 1));
  return RETRY_DELAY_MINUTES[index]!;
}

interface ClaimedOutboxRow {
  id: number;
  kind: OutboxKind;
  payload: Record<string, unknown>;
  attempts: number;
  leaseUntil: Date;
}

const readDbClock = async (db: Db): Promise<Date> =>
  new Date((await queryRows<{ now: Date | string }>(db, sql`SELECT clock_timestamp() AS now`))[0]!.now);

async function claimOutboxBatch(db: Db, limit: number, now: Date): Promise<ClaimedOutboxRow[]> {
  const leaseUntil = new Date(now.getTime() + OUTBOX_LEASE_MINUTES * 60_000);
  return db.transaction(async (tx) => {
    const tdb = tx as unknown as Db;
    const rows = await queryRows<{
      id: number; kind: OutboxKind; payload: Record<string, unknown>; attempts: number;
    }>(
      tdb,
      sql`
        WITH candidate AS (
          SELECT id FROM outbox
          WHERE done_at IS NULL
            AND attempts < ${OUTBOX_MAX_ATTEMPTS}
            AND next_attempt_at <= ${now.toISOString()}::timestamptz
            AND (locked_until IS NULL OR locked_until <= ${now.toISOString()}::timestamptz)
          ORDER BY next_attempt_at ASC, id ASC
          LIMIT ${limit}
          FOR UPDATE SKIP LOCKED
        )
        UPDATE outbox o SET locked_until = ${leaseUntil.toISOString()}::timestamptz
        FROM candidate c WHERE o.id = c.id
        RETURNING o.id, o.kind, o.payload, o.attempts
      `,
    );
    return rows.map((r) => ({ id: Number(r.id), kind: r.kind, payload: r.payload, attempts: Number(r.attempts), leaseUntil }));
  });
}

async function markDone(db: Db, row: ClaimedOutboxRow, now: Date): Promise<boolean> {
  const payloadUpdate =
    row.kind === 'transfer_invite_mail'
      ? { payload: sql`${outbox.payload} - 'sealedToken'` }
      : {};
  const updated = await db
    .update(outbox)
    .set({ doneAt: now, lockedUntil: null, lastError: null, ...payloadUpdate })
    .where(and(eq(outbox.id, row.id), eq(outbox.lockedUntil, row.leaseUntil)))
    .returning({ id: outbox.id });
  return updated.length > 0;
}

async function markDeadRefundFailed(
  db: Db,
  row: ClaimedOutboxRow,
  nextAttempts: number,
  nextAttemptAt: Date,
  lastError: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const tdb = tx as unknown as Db;
    const updated = await tdb
      .update(outbox)
      .set({ attempts: nextAttempts, nextAttemptAt, lockedUntil: null, lastError })
      .where(and(eq(outbox.id, row.id), eq(outbox.lockedUntil, row.leaseUntil)))
      .returning({ id: outbox.id });
    if (updated.length === 0) return false;

    const refundId = Number(row.payload.refundId);
    const hasAttempt = 'attempt' in row.payload && row.payload.attempt !== undefined;
    const validAttempt =
      typeof row.payload.attempt === 'number' &&
      Number.isInteger(row.payload.attempt) &&
      row.payload.attempt >= 1 &&
      row.payload.attempt <= 2_147_483_647;
    if (Number.isInteger(refundId) && refundId > 0 && refundId <= 2_147_483_647 && (!hasAttempt || validAttempt)) {
      const noteTag = `[outbox: ${lastError}]`;
      const attemptFilter = hasAttempt ? sql`AND attempt = ${row.payload.attempt as number}` : sql``;
      await tdb.execute(sql`
        UPDATE refunds
        SET status = 'failed',
            failure_confirmed = false,
            last_failed_at = clock_timestamp(),
            note = CASE
              WHEN note IS NULL OR btrim(note) = '' THEN ${noteTag}
              ELSE note || ' ' || ${noteTag}
            END
        WHERE id = ${refundId} AND status = 'queued' ${attemptFilter}
      `);
    }
    return true;
  });
}

async function markFailed(
  db: Db, row: ClaimedOutboxRow, now: Date, err: unknown, secretsToRedact: readonly string[],
): Promise<void> {
  const nextAttempts = row.attempts + 1;
  const nextAttemptAt = new Date(now.getTime() + retryDelayMinutesForAttempt(nextAttempts) * 60_000);
  const lastError = sanitizeErrorMessage(err, secretsToRedact);
  if (nextAttempts >= OUTBOX_MAX_ATTEMPTS && row.kind === 'send_refund') {
    if (await markDeadRefundFailed(db, row, nextAttempts, nextAttemptAt, lastError)) {
      console.error(`Outbox dead-lettered job id=${row.id} kind=${row.kind} attempts=${nextAttempts}: ${lastError}`);
    }
    return;
  }
  const stripToken =
    nextAttempts >= OUTBOX_MAX_ATTEMPTS && row.kind === 'transfer_invite_mail'
      ? { payload: sql`${outbox.payload} - 'sealedToken'` }
      : {};
  const updated = await db
    .update(outbox)
    .set({ attempts: nextAttempts, nextAttemptAt, lockedUntil: null, lastError, ...stripToken })
    .where(and(eq(outbox.id, row.id), eq(outbox.lockedUntil, row.leaseUntil)))
    .returning({ id: outbox.id });
  if (updated.length > 0 && nextAttempts >= OUTBOX_MAX_ATTEMPTS) {
    console.error(`Outbox dead-lettered job id=${row.id} kind=${row.kind} attempts=${nextAttempts}: ${lastError}`);
  }
}

export async function runOutbox(
  db: Db, handlers: OutboxHandlers, options: RunOutboxOptions = {},
): Promise<RunOutboxResult> {
  const limit = Math.max(1, Math.min(options.limit ?? DEFAULT_LIMIT, 200));
  // The database counts microseconds and a Date does not: rounding down would leave out a job added this very moment.
  const claimNow = options.now ?? new Date((await readDbClock(db)).getTime() + 1);
  const claimed = await claimOutboxBatch(db, limit, claimNow);
  let done = 0;
  let failed = 0;

  for (const row of claimed) {
    try {
      const handler = handlers[row.kind];
      if (!handler) throw new Error(`No outbox handler registered for kind "${row.kind}"`);
      await handler(row.payload);
      try {
        if (await markDone(db, row, options.now ?? (await readDbClock(db)))) done++;
      } catch (dbErr) {
        console.error(`Outbox markDone failed id=${row.id}:`, sanitizeErrorMessage(dbErr, options.secretsToRedact ?? []));
      }
    } catch (err) {
      try {
        await markFailed(db, row, options.now ?? (await readDbClock(db)), err, options.secretsToRedact ?? []);
      } catch (dbErr) {
        console.error(`Outbox markFailed failed id=${row.id}:`, sanitizeErrorMessage(dbErr, options.secretsToRedact ?? []));
      }
      failed++;
    }
  }
  return { claimed: claimed.length, done, failed };
}
