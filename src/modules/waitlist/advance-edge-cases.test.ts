import type { PGlite } from '@electric-sql/pglite';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { queryRows, type Db } from '@/db/client';
import { outbox, seatClaims, waitlistEntries } from '@/db/schema';
import { createTestDb, createTestDbWithClient } from '@/db/testing';
import { finalizeExpiredLotteries } from '@/modules/ballot';
import { getAvailability, getLimits } from '@/modules/booking';
import { enableDemoModeForTest } from '@/modules/demo/demo-test-fixtures';
import { handleAdvanceWaitlist, type WaitlistMailHandlerDeps } from '@/modules/mail/waitlist-mail-handlers';
import { createResaleListing, holdResaleListing } from '@/modules/resale';
import { advanceAllWaitlists, advanceWaitlistForStand, joinWaitlist } from './index';
import { buyReservedSeats, seedWaitlistWorld, type WaitlistTestWorld } from './waitlist-test-fixtures';

let db: Db;
let fx: WaitlistTestWorld;

async function seed(finishCapacity: number) {
  db = await createTestDb();
  fx = await seedWaitlistWorld(db, { finishCapacity });
}

async function join(userId: string, quantity: number): Promise<number> {
  const joined = await joinWaitlist(db, { userId, raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity });
  if (!joined.ok) throw new Error(JSON.stringify(joined.error));
  return joined.value.entryId;
}

async function statusOf(entryId: number): Promise<string | undefined> {
  const [row] = await db.select({ status: waitlistEntries.status }).from(waitlistEntries).where(eq(waitlistEntries.id, entryId));
  return row?.status;
}

const freeSeats = (...seatIds: number[]) =>
  db.execute(sql`DELETE FROM seat_claims WHERE seat_id = ANY(${sql.param(seatIds)}::int[])`);
const waitlistHeld = () => db.select().from(seatClaims).where(eq(seatClaims.state, 'waitlist_held'));

describe('waiting list offers that go wrong halfway', () => {
  beforeEach(() => seed(2));

  it('keeps no seat when another visitor takes one of them during the offer', async () => {
    await buyReservedSeats(db, { userId: fx.users[0]!, raceDayId: fx.raceDayId, seatIds: fx.finishSeats, ref: 'full' });
    const entryId = await join(fx.users[1]!, 2);
    await freeSeats(...fx.finishSeats);
    // Stands in for a rival whose claim lands between the seat choice and the write.
    await db.execute(sql.raw(`
      CREATE FUNCTION lose_one_seat() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.seat_id = ${fx.finishSeats[0]!} THEN RETURN NULL; END IF; RETURN NEW; END $$;
    `));
    await db.execute(sql`CREATE TRIGGER lose_one_seat BEFORE INSERT ON seat_claims FOR EACH ROW EXECUTE FUNCTION lose_one_seat()`);

    expect(await advanceWaitlistForStand(db, fx.raceDayId, fx.finishStandId)).toMatchObject({
      offered: 0, stoppedReason: 'no_free_seats',
    });
    expect(await waitlistHeld()).toEqual([]);
    expect(await statusOf(entryId)).toBe('waiting');

    await db.execute(sql`DROP TRIGGER lose_one_seat ON seat_claims`);
    expect((await advanceAllWaitlists(db)).totalOffered).toBe(1);
    expect(await waitlistHeld()).toHaveLength(2);
  });
});

describe('waiting list and resale holds', () => {
  beforeEach(() => seed(8));

  it('passes over a first visitor whose resale hold fills their daily limit', async () => {
    const [seller, first, owner, second] = fx.users as [string, string, string, string];
    const sold = await buyReservedSeats(db, { userId: seller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], ref: 'seller' });
    await buyReservedSeats(db, { userId: first, raceDayId: fx.raceDayId, seatIds: fx.finishSeats.slice(1, 5), ref: 'first' });
    await buyReservedSeats(db, { userId: owner, raceDayId: fx.raceDayId, seatIds: fx.finishSeats.slice(5), ref: 'owner' });
    const firstEntry = await join(first, 2);
    const secondEntry = await join(second, 1);
    const listed = await createResaleListing(db, { actorId: seller, ticketCode: sold.tickets[0]!.code, askPriceMinor: 5_000 });
    if (!listed.ok) throw new Error(listed.error);
    expect((await holdResaleListing(db, { buyerId: first, listingId: listed.value.id, locale: 'en' })).ok).toBe(true);
    await freeSeats(fx.finishSeats[5]!);

    expect((await advanceAllWaitlists(db)).totalOffered).toBe(1);
    expect(await statusOf(firstEntry)).toBe('skipped_limit');
    expect(await statusOf(secondEntry)).toBe('offered');
  });
});

describe('waiting list after a ballot closes', () => {
  enableDemoModeForTest();
  beforeEach(() => seed(1));

  it('never offers a seat of a live ballot to a demo visitor', async () => {
    await buyReservedSeats(db, { userId: fx.users[0]!, raceDayId: fx.raceDayId, seatIds: fx.finishSeats, ref: 'full' });
    const demoEntry = await join(fx.demoUsers[0]!, 1);
    await freeSeats(...fx.finishSeats);
    await db.execute(sql`
      INSERT INTO lotteries (race_day_id, status, registration_opens_at, registration_closes_at, claim_ends_at,
        seed_commitment, seed_secret_ciphertext, seed_revealed, entries_digest, stand_capacities, drawn_at)
      VALUES (${fx.raceDayId}, 'claim_window', now() - interval '9 days', now() - interval '3 days', now() - interval '1 minute',
        repeat('a', 64), 'v1:' || repeat('a', 24) || ':' || repeat('a', 32) || ':' || repeat('a', 128),
        repeat('b', 64), repeat('c', 64), '{}'::jsonb, now() - interval '3 days')
    `);

    expect(await finalizeExpiredLotteries(db)).toBe(1);
    const jobs = await db.select().from(outbox).where(and(eq(outbox.kind, 'advance_waitlist'), sql`dedupe_key LIKE '%ballot_done%'`));
    for (const job of jobs) await handleAdvanceWaitlist({ db } as WaitlistMailHandlerDeps, job.payload as Record<string, unknown>);

    expect(await statusOf(demoEntry)).toBe('waiting');
    const availability = await getAvailability(db, fx.raceDayId);
    expect(JSON.stringify(availability)).toContain('"free":1');
  });

  it('serves real visitors when a queued job does not name a visitor type', async () => {
    await buyReservedSeats(db, { userId: fx.users[0]!, raceDayId: fx.raceDayId, seatIds: fx.finishSeats, ref: 'full' });
    const demoEntry = await join(fx.demoUsers[0]!, 1);
    const realEntry = await join(fx.users[1]!, 1);
    await freeSeats(...fx.finishSeats);

    await handleAdvanceWaitlist({ db } as WaitlistMailHandlerDeps, { raceDayId: fx.raceDayId, standId: fx.finishStandId });
    expect(await statusOf(realEntry)).toBe('offered');
    expect(await statusOf(demoEntry)).toBe('waiting');
  });

  it('calls the next demo visitor after the regular sweep closes a demo invitation that ran out', async () => {
    await buyReservedSeats(db, { userId: fx.users[0]!, raceDayId: fx.raceDayId, seatIds: fx.finishSeats, ref: 'full' });
    const first = await join(fx.demoUsers[0]!, 1);
    const second = await join(fx.demoUsers[1]!, 1);
    await freeSeats(...fx.finishSeats);
    await advanceWaitlistForStand(db, fx.raceDayId, fx.finishStandId, { isDemo: true });
    expect(await statusOf(first)).toBe('offered');
    await db.execute(sql`UPDATE waitlist_entries SET offer_expires_at = clock_timestamp() - interval '1 minute' WHERE id = ${first}`);
    await db.delete(outbox);

    expect((await advanceAllWaitlists(db)).totalExpiredOffers).toBe(1);
    const jobs = await db.select().from(outbox).where(eq(outbox.kind, 'advance_waitlist'));
    expect(jobs).toHaveLength(1);
    await handleAdvanceWaitlist({ db } as WaitlistMailHandlerDeps, jobs[0]!.payload as Record<string, unknown>);

    expect(await statusOf(first)).toBe('expired');
    expect(await statusOf(second)).toBe('offered');
  });
});

function overwriteClockRow(result: unknown, fakeNow: Date): void {
  if (!result || typeof result !== 'object' || !('rows' in result)) return;
  const rows = (result as { rows: unknown[] }).rows;
  const first = rows[0];
  if (!first) return;
  if (Array.isArray(first)) {
    first[0] = fakeNow;
  } else if (typeof first === 'object' && 'now' in first) {
    (first as { now: Date }).now = fakeNow;
  }
}

interface CutoffInterceptor {
  candidateSeatLockCounts: number[];
  restore: () => void;
  disable: () => void;
}

function installCutoffDuringSeatLockInterceptor(pglite: PGlite, cutoffMs: number): CutoffInterceptor {
  const originalTransaction = pglite.transaction.bind(pglite);
  const candidateSeatLockCounts: number[] = [];
  let enabled = true;
  pglite.transaction = (async (work: Parameters<PGlite['transaction']>[0]) =>
    originalTransaction(async (tx) => {
      let seatLockCount = 0;
      let pastCutoff = false;
      const originalQuery = tx.query.bind(tx);
      tx.query = (async (...args: Parameters<typeof originalQuery>) => {
        const text = String(args[0]);
        const result = await originalQuery(...args);
        if (enabled && /\bFROM\s+"?seats\b/i.test(text) && /\bFOR\s+NO\s+KEY\s+UPDATE\b/i.test(text)) {
          seatLockCount += 1;
          pastCutoff = true;
          return result;
        }
        if (enabled && pastCutoff && /SELECT\s+clock_timestamp\(\)\s+AS\s+now/i.test(text)) {
          pastCutoff = false;
          overwriteClockRow(result, new Date(cutoffMs + 5_000));
        }
        return result;
      }) as typeof originalQuery;
      try {
        return await work(tx);
      } finally {
        if (seatLockCount > 0) candidateSeatLockCounts.push(seatLockCount);
      }
    })) as PGlite['transaction'];
  return {
    candidateSeatLockCounts,
    restore: () => {
      pglite.transaction = originalTransaction;
    },
    disable: () => {
      enabled = false;
    },
  };
}

async function setupCutoffSeatLockScenario() {
  const { db: testDb, client } = await createTestDbWithClient();
  const testFx = await seedWaitlistWorld(testDb, { finishCapacity: 2 });
  const [sLow, sHigh] = [...testFx.finishSeats].sort((a, b) => a - b) as [number, number];
  await buyReservedSeats(testDb, { userId: testFx.users[0]!, raceDayId: testFx.raceDayId, seatIds: [sLow, sHigh], ref: 'full' });
  const j1 = await joinWaitlist(testDb, { userId: testFx.users[1]!, raceDayId: testFx.raceDayId, standId: testFx.finishStandId, quantity: 1 });
  const j2 = await joinWaitlist(testDb, { userId: testFx.users[2]!, raceDayId: testFx.raceDayId, standId: testFx.finishStandId, quantity: 1 });
  if (!j1.ok || !j2.ok) throw new Error('join failed');
  await testDb.execute(sql`DELETE FROM seat_claims WHERE seat_id = ${sLow}`);
  await advanceWaitlistForStand(testDb, testFx.raceDayId, testFx.finishStandId);
  await testDb.execute(sql`DELETE FROM seat_claims WHERE seat_id = ${sHigh}`);
  const { salesCloseMinutes } = await getLimits(testDb);
  await testDb.execute(sql`UPDATE race_days SET first_race_at = clock_timestamp() + make_interval(mins => ${salesCloseMinutes + 1}::int) WHERE id = ${testFx.raceDayId}`);
  const [dayRow] = await queryRows<{ first_race_at: Date | string }>(
    testDb,
    sql`SELECT first_race_at FROM race_days WHERE id = ${testFx.raceDayId}`,
  );
  const cutoffMs = new Date(dayRow!.first_race_at).getTime() - salesCloseMinutes * 60_000;
  return { testDb, client, testFx, sLow, sHigh, entry1: j1.value.entryId, entry2: j2.value.entryId, cutoffMs };
}

describe('waiting list cut-off during seat lock', () => {
  it('stops without locking extra seats when sales close during seat lock, then expires on the next sweep', async () => {
    const s = await setupCutoffSeatLockScenario();
    const interceptor = installCutoffDuringSeatLockInterceptor(s.client, s.cutoffMs);
    const held = () => s.testDb.select().from(seatClaims).where(eq(seatClaims.state, 'waitlist_held'));
    const entryStatus = async (id: number) =>
      (await s.testDb.select({ status: waitlistEntries.status }).from(waitlistEntries).where(eq(waitlistEntries.id, id)))[0]?.status;
    try {
      const first = await advanceWaitlistForStand(s.testDb, s.testFx.raceDayId, s.testFx.finishStandId);
      expect(first).toMatchObject({ offered: 0, expiredWaiting: 0, cancelled: 0, stoppedReason: 'sales_closed' });
      expect(interceptor.candidateSeatLockCounts).toEqual([1]);
      expect((await held()).map((row) => row.seatId)).toEqual([s.sLow]);
      expect(await entryStatus(s.entry1)).toBe('offered');
      expect(await entryStatus(s.entry2)).toBe('waiting');

      interceptor.disable();
      await s.testDb.execute(sql`UPDATE race_days SET first_race_at = clock_timestamp() + interval '1 minute' WHERE id = ${s.testFx.raceDayId}`);
      const second = await advanceWaitlistForStand(s.testDb, s.testFx.raceDayId, s.testFx.finishStandId);
      expect(second).toMatchObject({ stoppedReason: 'sales_closed', offered: 0, expiredWaiting: 1, expiredOffers: 1 });
      expect(await held()).toEqual([]);
      expect(await entryStatus(s.entry1)).toBe('expired');
      expect(await entryStatus(s.entry2)).toBe('expired');
    } finally {
      interceptor.restore();
    }
  });
});

describe('demo waiters never jump ahead of waiting real customers', () => {
  beforeEach(() => seed(2));

  it('keeps demo waiters waiting while any real customer waits on that stand', async () => {
    await buyReservedSeats(db, { userId: fx.users[0]!, raceDayId: fx.raceDayId, seatIds: fx.finishSeats, ref: 'full' });
    const realEntry = await join(fx.users[1]!, 1);
    const demoEntry = await join(fx.demoUsers[0]!, 1);
    await freeSeats(fx.finishSeats[0]!);

    await handleAdvanceWaitlist(
      { db } as WaitlistMailHandlerDeps,
      { raceDayId: fx.raceDayId, standId: fx.finishStandId, isDemo: true },
    );
    expect(await advanceWaitlistForStand(db, fx.raceDayId, fx.finishStandId, { isDemo: true })).toMatchObject({
      offered: 0,
    });
    expect(await advanceAllWaitlists(db, { isDemo: true })).toMatchObject({ standsProcessed: 0, totalOffered: 0 });

    expect(await statusOf(realEntry)).toBe('waiting');
    expect(await statusOf(demoEntry)).toBe('waiting');
    expect(await waitlistHeld()).toEqual([]);
    const availability = await getAvailability(db, fx.raceDayId);
    expect(JSON.stringify(availability)).toContain('"free":1');
  });

  it('invites a demo waiter once the real customer is served', async () => {
    await buyReservedSeats(db, { userId: fx.users[0]!, raceDayId: fx.raceDayId, seatIds: fx.finishSeats, ref: 'full' });
    const realEntry = await join(fx.users[1]!, 1);
    const demoEntry = await join(fx.demoUsers[0]!, 1);
    await freeSeats(fx.finishSeats[0]!);

    expect((await advanceAllWaitlists(db)).totalOffered).toBe(1);
    expect(await statusOf(realEntry)).toBe('offered');
    expect(await statusOf(demoEntry)).toBe('waiting');

    await freeSeats(fx.finishSeats[1]!);
    expect((await advanceAllWaitlists(db, { isDemo: true })).totalOffered).toBe(1);
    expect(await statusOf(demoEntry)).toBe('offered');
  });

  it('invites a demo waiter once the real customer cancels', async () => {
    await buyReservedSeats(db, { userId: fx.users[0]!, raceDayId: fx.raceDayId, seatIds: fx.finishSeats, ref: 'full' });
    const realEntry = await join(fx.users[1]!, 1);
    const demoEntry = await join(fx.demoUsers[0]!, 1);
    await freeSeats(fx.finishSeats[0]!);

    await db.execute(sql`
      UPDATE waitlist_entries
      SET status = 'cancelled', resolved_at = clock_timestamp()
      WHERE id = ${realEntry}
    `);
    expect(await advanceWaitlistForStand(db, fx.raceDayId, fx.finishStandId, { isDemo: true })).toMatchObject({
      offered: 1,
    });
    expect(await statusOf(demoEntry)).toBe('offered');
  });
});
