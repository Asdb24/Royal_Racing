import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { outbox, seatClaims, waitlistEntries } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { finalizeExpiredLotteries } from '@/modules/ballot';
import { getAvailability } from '@/modules/booking';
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
    expect((await advanceAllWaitlists(db, { isDemo: true })).totalOffered).toBe(0);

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
