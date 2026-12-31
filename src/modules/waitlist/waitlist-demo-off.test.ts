import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { outbox, seatClaims } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { handleAdvanceWaitlist, type WaitlistMailHandlerDeps } from '@/modules/mail/waitlist-mail-handlers';
import { advanceWaitlistForStand, expireWaitlistOffersTx, joinWaitlist } from './index';
import { buyReservedSeats, seedWaitlistWorld, type WaitlistTestWorld } from './waitlist-test-fixtures';

let db: Db;
let fx: WaitlistTestWorld;

/** Two demo visitors wait for a stand whose only seat has just come back. */
beforeEach(async () => {
  vi.stubEnv('DEMO_MODE', 'true');
  db = await createTestDb();
  fx = await seedWaitlistWorld(db, { finishCapacity: 1 });
  await buyReservedSeats(db, { userId: fx.users[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], ref: 'off_1' });
  for (const userId of fx.demoUsers) {
    expect((await joinWaitlist(db, { userId, raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity: 1 })).ok).toBe(true);
  }
  await db.delete(seatClaims);
});

afterEach(() => vi.unstubAllEnvs());

const runQueuedDemoCall = () => handleAdvanceWaitlist(
  { db } as WaitlistMailHandlerDeps, { raceDayId: fx.raceDayId, standId: fx.finishStandId, isDemo: true },
);

it('holds no seat for a demo visitor once the demo is off', async () => {
  vi.stubEnv('DEMO_MODE', 'false');
  await runQueuedDemoCall();
  expect(await db.select().from(seatClaims)).toEqual([]);

  vi.stubEnv('DEMO_MODE', 'true');
  await runQueuedDemoCall();
  expect(await db.select().from(seatClaims)).toHaveLength(1);
});

it.each([['false', 0], ['true', 1]])('with DEMO_MODE=%s an offer that runs out calls %i more demo visitor', async (mode, calls) => {
  await advanceWaitlistForStand(db, fx.raceDayId, fx.finishStandId, { isDemo: true });
  await db.delete(outbox).where(eq(outbox.kind, 'advance_waitlist'));
  await db.execute(sql`UPDATE waitlist_entries SET offer_expires_at = clock_timestamp() - interval '1 minute' WHERE status = 'offered'`);
  vi.stubEnv('DEMO_MODE', mode);
  await db.transaction((tx) => expireWaitlistOffersTx(tx as unknown as Db, fx.raceDayId, fx.finishStandId));
  expect(await db.select().from(outbox).where(eq(outbox.kind, 'advance_waitlist'))).toHaveLength(calls);
});
