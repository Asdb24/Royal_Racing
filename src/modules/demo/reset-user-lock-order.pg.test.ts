import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { queryRows } from '@/db/client';
import { users } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { holdSeats } from '@/modules/booking';
import { isDeadlockError, seedConcurrencyWorld, truncateResetWorld, withConn } from './reset-concurrency-fixtures';
import { deleteStaleRealCustomersBatched } from './reset-delete-users';

let pgDb: PgTestDb;
let db: Db;

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});
beforeEach(() => truncateResetWorld(db));
afterAll(() => pgDb.drop());

async function waitForBlockedReset(): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    const [row] = await queryRows<{ c: number }>(
      db,
      sql`SELECT count(*)::int AS c FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    if (Number(row!.c) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('the reset never waited for the seat');
}

it('locks the seats of all deleted buyers in seat order, so a sale of the same seats never deadlocks', async () => {
  const fx = await seedConcurrencyWorld(db);
  const [low, high] = [fx.reservedSeats[0]!, fx.reservedSeats[1]!];
  await db.insert(users).values(
    ['old-a', 'old-b'].map((id) => ({ id, name: id, email: `${id}@example.com`, emailVerified: true, role: 'customer' as const })),
  );
  // The buyer deleted first holds the higher seat.
  for (const [userId, seatId] of [['old-a', high], ['old-b', low]] as const) {
    const held = await holdSeats(db, { userId, raceDayId: fx.day.id, seatIds: [seatId], locale: 'en' });
    expect(held.ok).toBe(true);
  }
  await db.execute(sql`UPDATE users SET created_at = clock_timestamp() - interval '40 days' WHERE id IN ('old-a', 'old-b')`);

  let deletion: Promise<unknown> = Promise.resolve();
  const sale = withConn(pgDb, (cdb) =>
    cdb.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM seats WHERE id = ${low} FOR UPDATE`);
      deletion = withConn(pgDb, (other) => deleteStaleRealCustomersBatched(other));
      deletion.catch(() => undefined);
      await waitForBlockedReset();
      await tx.execute(sql`SELECT id FROM seats WHERE id = ${high} FOR UPDATE`);
    }),
  );
  const results = await Promise.allSettled([sale, sale.catch(() => undefined).then(() => deletion)]);
  for (const result of results) {
    if (result.status === 'rejected') {
      expect(isDeadlockError(result.reason), 'unexpected 40P01 deadlock').toBe(false);
      throw result.reason;
    }
  }
  const left = await queryRows<{ id: string }>(db, sql`SELECT id FROM users WHERE id IN ('old-a', 'old-b')`);
  expect(left).toEqual([]);
  const claims = await queryRows(db, sql`SELECT 1 FROM seat_claims`);
  expect(claims).toEqual([]);
});
