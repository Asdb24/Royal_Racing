import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { orders, outbox, seatClaims, tickets, users, waitlistEntries } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { adminCancelRaceDay, adminRefundOrder } from '@/modules/admin';
import { holdGeneral, holdSeats } from '@/modules/booking';
import { race } from '@/modules/booking/hold-test-fixtures';
import { cancelTicket } from '@/modules/tickets';
import {
  advanceAllWaitlists,
  advanceWaitlistForStand,
  claimWaitlistOffer,
  joinWaitlist,
} from './index';
import {
  buyReservedSeats,
  buyStandingSeats,
  seedWaitlistWorld,
  truncateWaitlistWorld,
  type WaitlistTestWorld,
} from './waitlist-test-fixtures';

let pgDb: PgTestDb;
let db: Db;
let fx: WaitlistTestWorld;

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

afterAll(async () => {
  await pgDb.drop();
});

beforeEach(async () => {
  await truncateWaitlistWorld(db);
  fx = await seedWaitlistWorld(db, { finishCapacity: 6, standingCapacity: 2, userCount: 15 });
});

describe('waitlist PostgreSQL real-connection races', () => {
  it('blocks ordinary buyers from stealing a freed seat while someone is waiting', async () => {
    const sold = await buyReservedSeats(db, {
      userId: fx.users[0]!, raceDayId: fx.raceDayId, seatIds: fx.finishSeats.slice(0, 6), ref: 'race_free_1',
    });
    const j1 = await joinWaitlist(db, { userId: fx.users[1]!, raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity: 1 });
    expect(j1.ok).toBe(true);
    const targetTicket = sold.tickets[5]!;
    const targetSeatId = targetTicket.seatId;

    const tasks: Array<(cdb: Db) => Promise<unknown>> = [
      (cdb: Db) => cancelTicket(cdb, { userId: fx.users[0]!, ticketCode: targetTicket.code, expectedAmountMinor: 10000 }),
      (cdb: Db) => advanceWaitlistForStand(cdb, fx.raceDayId, fx.finishStandId),
      ...fx.users.slice(2, 10).map((uid) => (cdb: Db) =>
        holdSeats(cdb, { userId: uid, raceDayId: fx.raceDayId, seatIds: [targetSeatId], locale: 'en' }),
      ),
    ];
    const results = await Promise.all(
      tasks.map((fn) => race(pgDb.pool, 1, fn).then((r) => r[0])),
    );
    const buyerWins = results.slice(2).filter((r) => (r as { ok?: boolean }).ok === true);
    expect(buyerWins).toHaveLength(0);
    await advanceWaitlistForStand(db, fx.raceDayId, fx.finishStandId);
    const [entry] = await db.select().from(waitlistEntries).where(eq(waitlistEntries.userId, fx.users[1]!));
    expect(entry?.status).toBe('offered');
  });
});

describe('waitlist PostgreSQL join and claim races', () => {
  it('handles 20 concurrent joinWaitlist calls for one user and two freed seats concurrently', async () => {
    await buyReservedSeats(db, {
      userId: fx.users[0]!, raceDayId: fx.raceDayId, seatIds: fx.finishSeats.slice(0, 6), ref: 'race_two_1',
    });
    const joins = await race(pgDb.pool, 20, (cdb) =>
      joinWaitlist(cdb, { userId: fx.users[1]!, raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity: 1 }),
    );
    expect(joins.filter((r) => r.ok)).toHaveLength(1);
    expect(joins.filter((r) => !r.ok && r.error.code === 'ALREADY_JOINED')).toHaveLength(19);

    await joinWaitlist(db, { userId: fx.users[2]!, raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity: 1 });
    await joinWaitlist(db, { userId: fx.users[3]!, raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity: 1 });
    const allTickets = await db.select().from(tickets).orderBy(tickets.id);
    await Promise.all([
      race(pgDb.pool, 1, (cdb) => cancelTicket(cdb, { userId: fx.users[0]!, ticketCode: allTickets[0]!.code, expectedAmountMinor: 10000 })),
      race(pgDb.pool, 1, (cdb) => cancelTicket(cdb, { userId: fx.users[0]!, ticketCode: allTickets[1]!.code, expectedAmountMinor: 10000 })),
    ]);
    // Two concurrent job runners advance the queue without duplicate claims or deadlocks.
    await race(pgDb.pool, 2, (cdb) => advanceAllWaitlists(cdb));
    const offered = await db.select().from(waitlistEntries).where(eq(waitlistEntries.status, 'offered'));
    expect(offered).toHaveLength(2);
    expect(await db.select().from(seatClaims).where(eq(seatClaims.state, 'waitlist_held'))).toHaveLength(2);
  });

  it('allows only one tab to claim an offer and races claim against expiry safely', async () => {
    await buyStandingSeats(db, { userId: fx.users[0]!, raceDayId: fx.raceDayId, standId: fx.standingStandId, count: 2, ref: 'race_cl_1' });
    const j1 = await joinWaitlist(db, { userId: fx.users[1]!, raceDayId: fx.raceDayId, standId: fx.standingStandId, quantity: 1 });
    const j2 = await joinWaitlist(db, { userId: fx.users[2]!, raceDayId: fx.raceDayId, standId: fx.standingStandId, quantity: 1 });
    if (!j1.ok || !j2.ok) throw new Error('join failed');
    await db.execute(sql`DELETE FROM seat_claims WHERE race_day_id = ${fx.raceDayId} AND seat_id = ${fx.standingSeats[0]!}`);
    await advanceWaitlistForStand(db, fx.raceDayId, fx.standingStandId);

    const claims = await race(pgDb.pool, 2, (cdb) =>
      claimWaitlistOffer(cdb, { userId: fx.users[1]!, entryId: j1.value.entryId, locale: 'en' }),
    );
    expect(claims.filter((r) => r.ok)).toHaveLength(1);
    expect(claims.filter((r) => !r.ok)).toHaveLength(1);

    // Race claim against expiry for j2.
    await db.execute(sql`DELETE FROM seat_claims WHERE race_day_id = ${fx.raceDayId} AND seat_id = ${fx.standingSeats[1]!}`);
    await advanceWaitlistForStand(db, fx.raceDayId, fx.standingStandId);
    await db.execute(sql`UPDATE waitlist_entries SET offer_expires_at = clock_timestamp() - interval '1 millisecond' WHERE id = ${j2.value.entryId}`);
    const [claimRes, advRes] = await Promise.allSettled([
      race(pgDb.pool, 1, (cdb) => claimWaitlistOffer(cdb, { userId: fx.users[2]!, entryId: j2.value.entryId, locale: 'en' })),
      race(pgDb.pool, 1, (cdb) => advanceWaitlistForStand(cdb, fx.raceDayId, fx.standingStandId)),
    ]);
    expect(claimRes.status).toBe('fulfilled');
    expect(advRes.status).toBe('fulfilled');
    const [entry2] = await db.select().from(waitlistEntries).where(eq(waitlistEntries.id, j2.value.entryId));
    expect(['claimed', 'expired']).toContain(entry2?.status);
  });
});

describe('waitlist PostgreSQL lifecycle deadlock races', () => {
  it('races refund vs join with zero deadlocks', async () => {
    const sold = await buyReservedSeats(db, {
      userId: fx.users[0]!, raceDayId: fx.raceDayId, seatIds: fx.finishSeats.slice(0, 6), ref: 'race_mix_1',
    });
    const [refundRes, joinRes] = await Promise.allSettled([
      race(pgDb.pool, 1, (cdb) => adminRefundOrder(cdb, fx.admin, { orderId: sold.order.orderId, expectedAmountMinor: 60000, note: 'race' })),
      race(pgDb.pool, 1, (cdb) => joinWaitlist(cdb, { userId: fx.users[1]!, raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity: 1 })),
    ]);
    expect(refundRes.status).toBe('fulfilled');
    expect(joinRes.status).toBe('fulfilled');
    if (refundRes.status !== 'fulfilled' || joinRes.status !== 'fulfilled') return;
    expect(refundRes.value[0]!.ok).toBe(true);
    const joinVal = joinRes.value[0]!;
    expect(joinVal.ok || joinVal.error.code === 'SEATS_AVAILABLE').toBe(true);
    const [ord] = await db.select().from(orders).where(eq(orders.id, sold.order.orderId));
    expect(ord?.status).toBe('refunded');
    expect(await db.select().from(seatClaims).where(eq(seatClaims.orderId, sold.order.orderId))).toHaveLength(0);
    const entries = await db.select().from(waitlistEntries).where(eq(waitlistEntries.userId, fx.users[1]!));
    expect(entries).toHaveLength(joinVal.ok ? 1 : 0);
  });

  it('races user deletion during offer vs advance with zero deadlocks', async () => {
    await holdGeneral(db, { userId: fx.users[2]!, raceDayId: fx.raceDayId, standId: fx.standingStandId, count: 1, locale: 'en' });
    await db.insert(waitlistEntries).values({
      raceDayId: fx.raceDayId, standId: fx.finishStandId, venueId: fx.venueId,
      userId: fx.users[2]!, quantity: 1, status: 'offered', offeredPriceMinor: 10000, currency: 'JPY',
      offerExpiresAt: new Date(Date.now() + 1_800_000),
    });
    const [wl2] = await db.select().from(waitlistEntries).where(eq(waitlistEntries.userId, fx.users[2]!));
    await db.execute(sql`
      INSERT INTO seat_claims (race_day_id, seat_id, user_id, order_id, waitlist_entry_id, state, expires_at)
      VALUES (${fx.raceDayId}, ${fx.finishSeats[0]!}, ${fx.users[2]!}, NULL, ${wl2!.id}, 'waitlist_held', clock_timestamp() + interval '30 minutes')
    `);
    await db.insert(waitlistEntries).values({
      raceDayId: fx.raceDayId, standId: fx.finishStandId, venueId: fx.venueId,
      userId: fx.users[4]!, quantity: 1, status: 'waiting', currency: 'JPY',
    });
    const [delRes, advRes] = await Promise.allSettled([
      race(pgDb.pool, 1, (cdb) => cdb.delete(users).where(eq(users.id, fx.users[2]!))),
      race(pgDb.pool, 1, (cdb) => advanceWaitlistForStand(cdb, fx.raceDayId, fx.finishStandId)),
    ]);
    expect(delRes.status).toBe('fulfilled');
    expect(advRes.status).toBe('fulfilled');
    const [afterDel] = await db.select().from(waitlistEntries).where(eq(waitlistEntries.id, wl2!.id));
    expect(afterDel?.status).toBe('cancelled');
    expect(afterDel?.userId).toBeNull();
    const wlJobs = await db.select().from(outbox).where(eq(outbox.kind, 'advance_waitlist'));
    expect(wlJobs.some((j) => j.dedupeKey.includes(`user_del:${fx.users[2]}`))).toBe(true);
  });
});

describe('waitlist PostgreSQL cancelRaceDay race', () => {
  it('races cancelRaceDay during offer against claim with zero deadlocks or orphans', async () => {
    const j3 = await db.insert(waitlistEntries).values({
      raceDayId: fx.raceDayId, standId: fx.finishStandId, venueId: fx.venueId,
      userId: fx.users[3]!, quantity: 1, status: 'offered', offeredPriceMinor: 10000, currency: 'JPY',
      offerExpiresAt: new Date(Date.now() + 1_800_000),
    }).returning({ id: waitlistEntries.id });
    await db.execute(sql`
      INSERT INTO seat_claims (race_day_id, seat_id, user_id, order_id, waitlist_entry_id, state, expires_at)
      VALUES (${fx.raceDayId}, ${fx.finishSeats[1]!}, ${fx.users[3]!}, NULL, ${j3[0]!.id}, 'waitlist_held', clock_timestamp() + interval '30 minutes')
    `);
    const [cancelRes, claimRes] = await Promise.allSettled([
      race(pgDb.pool, 1, (cdb) => adminCancelRaceDay(cdb, fx.admin, { raceDayId: fx.raceDayId, confirmVenueName: 'Tokyo Racecourse', note: 'weather' })),
      race(pgDb.pool, 1, (cdb) => claimWaitlistOffer(cdb, { userId: fx.users[3]!, entryId: j3[0]!.id, locale: 'en' })),
    ]);
    expect(cancelRes.status).toBe('fulfilled');
    expect(claimRes.status).toBe('fulfilled');
    if (cancelRes.status !== 'fulfilled' || claimRes.status !== 'fulfilled') return;
    expect(cancelRes.value[0]!.ok).toBe(true);
    const claimVal = claimRes.value[0]!;
    const [afterCancel] = await db.select().from(waitlistEntries).where(eq(waitlistEntries.id, j3[0]!.id));
    const cancelMails = await db.select().from(outbox).where(eq(outbox.kind, 'waitlist_cancelled_mail'));
    if (claimVal.ok) {
      expect(afterCancel?.status).toBe('claimed');
      const [claimedOrd] = await db.select().from(orders).where(eq(orders.code, claimVal.value.code));
      expect(claimedOrd?.status).toBe('cancelled');
    } else {
      expect(['SALES_CLOSED', 'OFFER_EXPIRED', 'NOT_FOUND']).toContain(claimVal.error.code);
      expect(afterCancel?.status).toBe('cancelled');
      expect(cancelMails.length).toBeGreaterThanOrEqual(1);
    }
    expect(await db.select().from(seatClaims).where(eq(seatClaims.state, 'waitlist_held'))).toHaveLength(0);
    expect(await db.select().from(seatClaims).where(eq(seatClaims.state, 'held'))).toHaveLength(0);
    expect(await db.select().from(orders).where(eq(orders.status, 'pending'))).toHaveLength(0);
  });
});
