import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { outbox, seatClaims, waitlistEntries } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { adminCancelRaceDay, adminRetryDeadJob } from '@/modules/admin';
import { checkDemoWaitlistAction, runDemoReset } from '@/modules/demo';
import { enableDemoModeForTest } from '@/modules/demo/demo-test-fixtures';
import { listDeadJobsPage, OUTBOX_MAX_ATTEMPTS } from '@/modules/outbox';

enableDemoModeForTest();
import { createSimulatorGateway } from '@/modules/payments';
import {
  advanceAllWaitlists,
  advanceWaitlistForStand,
  claimWaitlistOffer,
  joinWaitlist,
  leaveWaitlist,
  listUserWaitlist,
} from './index';
import { buyReservedSeats, seedWaitlistWorld, type WaitlistTestWorld } from './waitlist-test-fixtures';

const sim = createSimulatorGateway({ secret: 'demo-wl-sim-secret-0123456789abcdef', siteUrl: 'http://localhost:3000' });

let db: Db;
let fx: WaitlistTestWorld;

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedWaitlistWorld(db, { finishCapacity: 1 });
});

describe('waitlist demo policy and realm isolation', () => {
  it('enforces same_realm policy and isolates demo and real waitlist operations', async () => {
    expect(checkDemoWaitlistAction({ isDemo: true }, 'joinWaitlist', { targetIsDemo: false })).toBe('FORBIDDEN');
    expect(checkDemoWaitlistAction({ isDemo: false }, 'claimWaitlistOffer', { targetIsDemo: true })).toBe('FORBIDDEN');
    expect(checkDemoWaitlistAction({ isDemo: true }, 'leaveWaitlist', { targetIsDemo: true })).toBe('ALLOW');

    await buyReservedSeats(db, {
      userId: fx.users[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], ref: 'demo_iso_1',
    });
    const realJoin = await joinWaitlist(db, { userId: fx.users[1]!, raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity: 1 });
    const demoJoin = await joinWaitlist(db, { userId: fx.demoUsers[0]!, raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity: 1 });
    expect(realJoin.ok && demoJoin.ok).toBe(true);
    if (!realJoin.ok || !demoJoin.ok) return;

    // Cross-realm leave/claim rejected.
    expect(await leaveWaitlist(db, { userId: fx.demoUsers[0]!, entryId: realJoin.value.entryId })).toEqual({ ok: false, error: 'NOT_FOUND' });
    expect(await claimWaitlistOffer(db, { userId: fx.demoUsers[0]!, entryId: realJoin.value.entryId, locale: 'en' })).toEqual({ ok: false, error: { code: 'NOT_FOUND' } });
    expect((await listUserWaitlist(db, fx.demoUsers[0]!)).map((e) => e.id)).toEqual([demoJoin.value.entryId]);
    expect((await listUserWaitlist(db, fx.users[1]!)).map((e) => e.id)).toEqual([realJoin.value.entryId]);

    // Demo admin cannot cancel a race day with an active real waitlist entry.
    await db.execute(sql`UPDATE orders SET is_demo = true WHERE is_demo = false`);
    expect(await adminCancelRaceDay(db, fx.demoAdmin, {
      raceDayId: fx.raceDayId, confirmVenueName: 'Tokyo Racecourse', note: 'blocked by real waitlist',
    })).toEqual({ ok: false, error: 'DEMO_READ_ONLY' });

    // Demo admin cannot see or retry real waitlist dead jobs.
    await db.insert(outbox).values({
      kind: 'waitlist_offer_mail', payload: { entryId: realJoin.value.entryId },
      dedupeKey: `real-dead-wl:${realJoin.value.entryId}`, attempts: OUTBOX_MAX_ATTEMPTS,
    });
    expect((await listDeadJobsPage(db, { demoOnly: true })).items).toHaveLength(0);
    const [realJob] = await db.select().from(outbox).where(sql`dedupe_key = ${`real-dead-wl:${realJoin.value.entryId}`}`);
    expect(await adminRetryDeadJob(db, fx.demoAdmin, realJob!.id, { simulator: sim })).toEqual({ ok: false, error: 'DEMO_READ_ONLY' });
  });
});

describe('waitlist demo reset and cron isolation', () => {
  it('cleans demo waitlist entries, claims, and mails on nightly reset while keeping real rows', async () => {
    await buyReservedSeats(db, {
      userId: fx.users[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], ref: 'demo_rst_1',
    });
    const realJoin = await joinWaitlist(db, { userId: fx.users[1]!, raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity: 1 });
    const demoJoin = await joinWaitlist(db, { userId: fx.demoUsers[0]!, raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity: 1 });
    expect(realJoin.ok && demoJoin.ok).toBe(true);
    if (!realJoin.ok || !demoJoin.ok) return;

    await db.execute(sql`UPDATE waitlist_entries SET status = 'cancelled', resolved_at = clock_timestamp() WHERE id = ${realJoin.value.entryId}`);
    await db.execute(sql`DELETE FROM seat_claims WHERE race_day_id = ${fx.raceDayId} AND seat_id = ${fx.finishSeats[0]!}`);
    await advanceWaitlistForStand(db, fx.raceDayId, fx.finishStandId, { isDemo: true });
    const [demoOffered] = await db.select().from(waitlistEntries).where(eq(waitlistEntries.id, demoJoin.value.entryId));
    expect(demoOffered?.status).toBe('offered');

    // Regression: colliding ballot entryId must NOT be treated as demo by dead-jobs/reset-ballot.
    await db.insert(outbox).values({
      kind: 'ballot_won_mail', payload: { entryId: demoJoin.value.entryId },
      dedupeKey: `real-ballot-collide:${demoJoin.value.entryId}`, attempts: OUTBOX_MAX_ATTEMPTS,
    });
    expect((await listDeadJobsPage(db, { demoOnly: true })).items.some((j) => j.kind === 'ballot_won_mail')).toBe(false);

    // Regression: demo advance_waitlist job IS scoped to demo admin.
    await db.insert(outbox).values({
      kind: 'advance_waitlist', payload: { raceDayId: fx.raceDayId, standId: fx.finishStandId, isDemo: true },
      dedupeKey: `demo-adv-dead:${demoJoin.value.entryId}`, attempts: OUTBOX_MAX_ATTEMPTS,
    });
    expect((await listDeadJobsPage(db, { demoOnly: true })).items.some((j) => j.kind === 'advance_waitlist')).toBe(true);

    const r1 = await runDemoReset(db, { demoMode: true, dataDir: null });
    expect(r1.ok).toBe(true);
    if (r1.ok) expect(r1.value.deletedDemoWaitlistEntries).toBe(1);
    expect(await db.select().from(seatClaims).where(eq(seatClaims.state, 'waitlist_held'))).toHaveLength(0);
    expect((await db.select().from(waitlistEntries)).map((w) => w.id)).toEqual([realJoin.value.entryId]);
    expect((await db.select().from(outbox).where(sql`kind = 'ballot_won_mail'`)).length).toBe(1);
  });

  it('prevents advanceAllWaitlists cron from offering real seats to demo waiters', async () => {
    await buyReservedSeats(db, {
      userId: fx.users[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], ref: 'demo_cron_1',
    });
    const demoJoin = await joinWaitlist(db, { userId: fx.demoUsers[0]!, raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity: 1 });
    expect(demoJoin.ok).toBe(true);
    await db.execute(sql`DELETE FROM seat_claims WHERE race_day_id = ${fx.raceDayId} AND seat_id = ${fx.finishSeats[0]!}`);
    expect((await advanceAllWaitlists(db)).totalOffered).toBe(0);
    expect(await db.select().from(seatClaims).where(eq(seatClaims.state, 'waitlist_held'))).toHaveLength(0);
  });
});
