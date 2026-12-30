import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { outbox, seatClaims, tickets, waitlistEntries } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { getAdminRaceDay, listAdminRaceDays } from '@/modules/admin';
import { createLottery, finalizeExpiredLotteries } from '@/modules/ballot';
import { getAvailability, holdSeats } from '@/modules/booking';
import { acceptTransfer, createTransfer, hashTransferToken, returnTransferredTicket } from '@/modules/tickets';
import { advanceWaitlistForStand, joinWaitlist } from './index';
import { buyReservedSeats, dbNow, seedWaitlistWorld, type WaitlistTestWorld } from './waitlist-test-fixtures';

const TICKET_SECRET = 'wl-integ-ticket-secret-0123456789abc';
const BALLOT_SECRET = 'wl-integ-ballot-secret-0123456789abc';

let db: Db;
let fx: WaitlistTestWorld;

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedWaitlistWorld(db, { finishCapacity: 2 });
});

async function setupActiveLottery(world: WaitlistTestWorld, database: Db) {
  const now = await dbNow(database);
  const created = await createLottery(database, world.admin, {
    raceDayId: world.raceDayId,
    registrationOpensAt: new Date(now.getTime() - 60_000),
    registrationClosesAt: new Date(now.getTime() + 3_600_000),
  }, { masterSecret: BALLOT_SECRET });
  if (!created.ok) throw new Error(`lottery create failed: ${created.error}`);
  return created.value.lotteryId;
}

describe('waitlist integrations with ballot, transfer, and admin', () => {
  it('blocks join during active ballot and enqueues advance_waitlist when ballot closes', async () => {
    const lotteryId = await setupActiveLottery(fx, db);
    expect(await joinWaitlist(db, {
      userId: fx.users[1]!, raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity: 1,
    })).toEqual({ ok: false, error: { code: 'BALLOT_ONLY' } });

    await db.execute(sql`
      UPDATE lotteries SET status = 'claim_window',
        seed_revealed = ${'a'.repeat(64)}, entries_digest = ${'b'.repeat(64)},
        stand_capacities = '{}'::jsonb, drawn_at = clock_timestamp(),
        claim_ends_at = clock_timestamp() - interval '1 minute'
      WHERE id = ${lotteryId}
    `);
    await db.insert(waitlistEntries).values({
      raceDayId: fx.raceDayId, standId: fx.finishStandId, venueId: fx.venueId,
      userId: fx.users[1]!, quantity: 1, status: 'waiting', currency: 'JPY',
    });
    expect(await finalizeExpiredLotteries(db)).toBe(1);
    const jobs = await db.select().from(outbox).where(eq(outbox.kind, 'advance_waitlist'));
    expect(jobs.some((j) => j.dedupeKey.includes(`ballot_done:${lotteryId}`))).toBe(true);
  });

  it('keeps daily ticket limit intact across waitlist_held and ticket transfers, and updates admin inventory counts', async () => {
    await buyReservedSeats(db, {
      userId: fx.users[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!, fx.finishSeats[1]!], ref: 'wl_tr_1',
    });
    const [t0] = await db.select().from(tickets).where(eq(tickets.seatId, fx.finishSeats[0]!));
    const tr = await createTransfer(db, {
      actorId: fx.users[0]!, ticketCode: t0!.code, toEmail: `${fx.users[2]}@example.com`, ticketSecret: TICKET_SECRET,
    });
    if (!tr.ok) throw new Error('transfer create failed');
    const rawToken = 'B'.repeat(43);
    await db.execute(sql`UPDATE ticket_transfers SET token_hash = ${hashTransferToken(rawToken)!} WHERE id = ${tr.value.transferId}`);
    const acc = await acceptTransfer(db, { actorId: fx.users[2]!, token: rawToken });
    expect(acc.ok).toBe(true);
    if (!acc.ok) return;
    expect((await returnTransferredTicket(db, { actorId: fx.users[2]!, ticketCode: acc.value.ticketCode })).ok).toBe(true);

    const j1 = await joinWaitlist(db, { userId: fx.users[1]!, raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity: 1 });
    expect(j1.ok).toBe(true);
    await db.execute(sql`DELETE FROM seat_claims WHERE race_day_id = ${fx.raceDayId} AND seat_id = ${fx.finishSeats[0]!}`);
    await advanceWaitlistForStand(db, fx.raceDayId, fx.finishStandId);
    await db.execute(sql`UPDATE seat_claims SET expires_at = clock_timestamp() - interval '5 minutes' WHERE state = 'waitlist_held'`);

    const detail = await getAdminRaceDay(db, fx.admin, fx.raceDaySlug);
    const finishRow = detail.ok ? detail.value?.stands.find((s) => s.code === 'finish') : undefined;
    expect(finishRow?.offeredCount).toBe(1);
    expect(finishRow?.waitingCount).toBe(0);
    expect(finishRow?.heldCount).toBe(1);
    expect(finishRow?.freeCount).toBe(0);
    const list = await listAdminRaceDays(db, fx.admin);
    expect(list.ok && list.value.items[0]?.heldCount).toBe(1);
    expect((await getAvailability(db, fx.raceDayId)).find((s) => s.standCode === 'finish')?.free).toBe(0);
    expect(await holdSeats(db, {
      userId: fx.users[3]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], locale: 'en',
    })).toMatchObject({ ok: false, error: { code: 'SEATS_TAKEN' } });
    expect(await db.select().from(seatClaims).where(eq(seatClaims.state, 'waitlist_held'))).toHaveLength(1);
  });
});
