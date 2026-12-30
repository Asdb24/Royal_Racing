import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createTestDb } from '@/db/testing';
import { enqueue, runOutbox } from './index';
import type { OutboxHandlers } from './types';

describe('a job queued a moment ago', () => {
  it('runs in a sweep that starts within the same millisecond', async () => {
    const db = await createTestDb();
    const queuedAt = '2026-12-28T10:00:00.000900Z';
    await enqueue(db, { kind: 'order_paid_mail', payload: { id: 1 }, dedupeKey: 'mail:fresh:1' });
    await db.execute(sql`UPDATE outbox SET next_attempt_at = ${queuedAt}::timestamptz`);
    // The database clock stands still at that moment.
    await db.execute(sql`CREATE SCHEMA still`);
    await db.execute(sql.raw(
      `CREATE FUNCTION still.clock_timestamp() RETURNS timestamptz LANGUAGE sql AS $$ SELECT timestamptz '${queuedAt}' $$`,
    ));
    await db.execute(sql`SET search_path = still, public, pg_catalog`);

    const result = await runOutbox(db, { order_paid_mail: async () => {} } as unknown as OutboxHandlers);

    expect(result).toEqual({ claimed: 1, done: 1, failed: 0 });
  });
});
