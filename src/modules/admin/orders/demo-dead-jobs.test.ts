import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import {
  lotteries,
  lotteryEntries,
  outbox,
  raceDays,
  stands,
  users,
  venues,
  waitlistEntries,
} from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { enableDemoModeForTest } from '@/modules/demo/demo-test-fixtures';
import type { Viewer } from '@/modules/identity';

enableDemoModeForTest();
import { countDeadJobs, listDeadJobsPage, OUTBOX_MAX_ATTEMPTS } from '@/modules/outbox';
import { createSimulatorGateway } from '@/modules/payments';
import { isDemoJob } from './demo-targets';
import { adminRetryDeadJob } from './recovery';

const sim = createSimulatorGateway({
  secret: 'demo-dead-jobs-secret-0123456789abcdef',
  siteUrl: 'http://localhost:3000',
});

let db: Db;
let demoAdmin: Viewer;
let realLotteryEntryId: number;
let demoLotteryEntryId: number;
let demoWaitlistEntryId: number;
let raceDayId: number;

async function insertDeadJob(kind: typeof outbox.$inferInsert.kind, payload: Record<string, unknown>, key: string) {
  const [row] = await db.insert(outbox).values({
    kind,
    payload,
    dedupeKey: key,
    attempts: OUTBOX_MAX_ATTEMPTS,
  }).returning();
  return row!.id;
}

beforeEach(async () => {
  db = await createTestDb();
  const demoExpiresAt = new Date(Date.now() + 86_400_000);
  await db.insert(users).values([
    { id: 'u-demo-admin', name: 'Demo Admin', email: 'demo-admin@example.com', emailVerified: true, role: 'admin', locale: 'en', isDemo: true, demoKind: 'admin', demoExpiresAt },
    { id: 'u-demo-user', name: 'Demo User', email: 'demo-user@example.com', emailVerified: true, role: 'customer', locale: 'en', isDemo: true, demoKind: 'customer', demoExpiresAt },
    { id: 'u-real-user', name: 'Real User', email: 'real-user@example.com', emailVerified: true, role: 'customer', locale: 'en' },
  ]);
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo-dead-jobs', nameEn: 'Tokyo Racecourse', country: 'JP', region: 'Tokyo',
    timezone: 'Asia/Tokyo', lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left',
    disciplines: ['gallop'], organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [day] = await db.insert(raceDays).values({
    slug: 'tokyo-dead-jobs-day', venueId: venue!.id, onDate: '2027-07-01',
    firstRaceAt: new Date('2027-07-01T01:00:00Z'), status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  raceDayId = day!.id;
  const [stand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 10, trackView: 'finish',
  }).returning();
  const [lottery] = await db.insert(lotteries).values({
    raceDayId: day!.id, status: 'open',
    registrationOpensAt: new Date('2027-06-01T00:00:00Z'),
    registrationClosesAt: new Date('2027-06-15T00:00:00Z'),
    seedCommitment: 'a'.repeat(64),
    seedSecretCiphertext: `v1:${'b'.repeat(24)}:${'c'.repeat(32)}:${'d'.repeat(128)}`,
  }).returning();
  const [realLe] = await db.insert(lotteryEntries).values({
    lotteryId: lottery!.id, raceDayId: day!.id, standId: stand!.id, venueId: venue!.id,
    userId: 'u-real-user', quantity: 1, status: 'submitted', isDemo: false,
  }).returning();
  const [demoLe] = await db.insert(lotteryEntries).values({
    lotteryId: lottery!.id, raceDayId: day!.id, standId: stand!.id, venueId: venue!.id,
    userId: 'u-demo-user', quantity: 1, status: 'submitted', isDemo: true,
  }).returning();
  const [demoWe] = await db.insert(waitlistEntries).values({
    raceDayId: day!.id, standId: stand!.id, venueId: venue!.id,
    userId: 'u-demo-user', quantity: 1, status: 'waiting', currency: 'JPY', isDemo: true,
  }).returning();
  realLotteryEntryId = realLe!.id;
  demoLotteryEntryId = demoLe!.id;
  demoWaitlistEntryId = demoWe!.id;
  demoAdmin = { id: 'u-demo-admin', name: 'Demo Admin', email: 'demo-admin@example.com', emailVerified: true, role: 'admin', locale: 'en', isDemo: true };
});

describe('ballot mail dead jobs demo scoping', () => {
  it('scopes ballot_won/lost/expired mail strictly to lottery_entries.is_demo without waitlist ID collision', async () => {
    const demoWon = await insertDeadJob('ballot_won_mail', { entryId: demoLotteryEntryId }, 'demo-bw');
    const demoLost = await insertDeadJob('ballot_lost_mail', { entryId: demoLotteryEntryId }, 'demo-bl');
    const demoExp = await insertDeadJob('ballot_expired_mail', { entryId: demoLotteryEntryId }, 'demo-be');
    const realWon = await insertDeadJob('ballot_won_mail', { entryId: realLotteryEntryId }, 'real-bw');
    const realLost = await insertDeadJob('ballot_lost_mail', { entryId: realLotteryEntryId }, 'real-bl');
    const realExp = await insertDeadJob('ballot_expired_mail', { entryId: realLotteryEntryId }, 'real-be');

    // Align numeric ID collision: demoWaitlistEntryId (1) === realLotteryEntryId (1).
    expect(demoWaitlistEntryId).toBe(realLotteryEntryId);

    for (const id of [demoWon, demoLost, demoExp]) {
      expect(await isDemoJob(db, id)).toBe(true);
    }
    for (const id of [realWon, realLost, realExp]) {
      expect(await isDemoJob(db, id)).toBe(false);
    }

    const demoPage = await listDeadJobsPage(db, { demoOnly: true });
    expect(demoPage.items.map((j) => j.id).sort((a, b) => a - b)).toEqual([demoWon, demoLost, demoExp]);
    expect(await countDeadJobs(db, true)).toBe(3);
    expect(await countDeadJobs(db, false)).toBe(6);

    expect(await adminRetryDeadJob(db, demoAdmin, realWon, { simulator: sim })).toEqual({ ok: false, error: 'DEMO_READ_ONLY' });
    const okRetry = await adminRetryDeadJob(db, demoAdmin, demoWon, { simulator: sim });
    expect(okRetry.ok).toBe(true);
  });
});

describe('race alert dead jobs demo scoping', () => {
  it('scopes dispatch_race_alerts and race_alert_mail including deleted-user fallback', async () => {
    const demoDispatch = await insertDeadJob('dispatch_race_alerts', { raceDayId, actorIsDemo: true }, 'demo-disp');
    const realDispatch = await insertDeadJob('dispatch_race_alerts', { raceDayId, actorIsDemo: false }, 'real-disp');
    const missingDispatch = await insertDeadJob('dispatch_race_alerts', { raceDayId }, 'miss-disp');

    const demoMail = await insertDeadJob('race_alert_mail', { userId: 'u-demo-user', actorIsDemo: false }, 'demo-mail');
    const realMail = await insertDeadJob('race_alert_mail', { userId: 'u-real-user', actorIsDemo: true }, 'real-mail');
    const deletedDemoMail = await insertDeadJob('race_alert_mail', { userId: 'u-deleted-demo', actorIsDemo: true }, 'del-demo-mail');
    const deletedRealMail = await insertDeadJob('race_alert_mail', { userId: 'u-deleted-real', actorIsDemo: false }, 'del-real-mail');

    for (const id of [demoDispatch, demoMail, deletedDemoMail]) {
      expect(await isDemoJob(db, id)).toBe(true);
    }
    for (const id of [realDispatch, missingDispatch, realMail, deletedRealMail]) {
      expect(await isDemoJob(db, id)).toBe(false);
    }

    const demoPage = await listDeadJobsPage(db, { demoOnly: true });
    expect(demoPage.items.map((j) => j.id).sort((a, b) => a - b)).toEqual([
      demoDispatch, demoMail, deletedDemoMail,
    ]);
    expect(await countDeadJobs(db, true)).toBe(3);

    expect(await adminRetryDeadJob(db, demoAdmin, realDispatch, { simulator: sim })).toEqual({ ok: false, error: 'DEMO_READ_ONLY' });
    expect(await adminRetryDeadJob(db, demoAdmin, realMail, { simulator: sim })).toEqual({ ok: false, error: 'DEMO_READ_ONLY' });
    expect(await adminRetryDeadJob(db, demoAdmin, deletedRealMail, { simulator: sim })).toEqual({ ok: false, error: 'DEMO_READ_ONLY' });
    expect((await adminRetryDeadJob(db, demoAdmin, demoDispatch, { simulator: sim })).ok).toBe(true);
    expect((await adminRetryDeadJob(db, demoAdmin, deletedDemoMail, { simulator: sim })).ok).toBe(true);

    const [retried] = await db.select().from(outbox).where(eq(outbox.id, demoDispatch));
    expect(retried?.attempts).toBe(0);
  });
});
