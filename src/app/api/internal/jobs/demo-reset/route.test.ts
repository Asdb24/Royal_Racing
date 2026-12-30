import { sql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { orders, raceDays, users, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { type OutboxHandlers } from '@/modules/outbox';
import { handleDemoResetRequest, handleDemoResetStatusRequest } from '../demo-reset-response';
import { handleJobsRequest } from '../jobs-response';

const JOBS_SECRET = 'jobs-test-secret-0123456789abcdefgh';
const noopHandlers: OutboxHandlers = {
  order_paid_mail: async () => {},
  late_refund_mail: async () => {},
  ticket_cancelled_mail: async () => {},
  transfer_invite_mail: async () => {},
  transfer_accepted_mail: async () => {},
  transfer_recalled_mail: async () => {},
  transfer_returned_mail: async () => {},
  transfer_cancelled_mail: async () => {},
  ballot_won_mail: async () => {},
  ballot_lost_mail: async () => {},
  ballot_expired_mail: async () => {},
  dispatch_race_alerts: async () => {},
  race_alert_mail: async () => {},
  advance_waitlist: async () => {},
  waitlist_offer_mail: async () => {},
  waitlist_skipped_mail: async () => {},
  waitlist_cancelled_mail: async () => {},
  resale_sold_mail: async () => {},
  send_refund: async () => {},
  expire_payment: async () => {},
};

async function seedDemoState() {
  const db = await createTestDb();
  const [venue] = await db
    .insert(venues)
    .values({
      slug: 'tokyo',
      nameEn: 'Tokyo',
      country: 'JP',
      region: 'Tokyo',
      timezone: 'Asia/Tokyo',
      lat: 35.66,
      lng: 139.48,
      surface: ['turf'],
      direction: 'left',
      disciplines: ['gallop'],
      organiser: 'JRA',
      status: 'active',
      sourceUrl: 'https://japanracing.jp/tokyo',
    })
    .returning();
  const [day] = await db
    .insert(raceDays)
    .values({
      slug: 'tokyo-2027-05-30',
      venueId: venue!.id,
      onDate: '2027-05-30',
      firstRaceAt: new Date(Date.now() + 10 * 86_400_000),
      status: 'closed',
      dateStatus: 'confirmed',
    })
    .returning();
  await db.insert(users).values({
    id: 'demo-cust-expired',
    name: 'Demo Visitor',
    email: 'expired@demo.royal-racing.invalid',
    emailVerified: true,
    isDemo: true,
    demoKind: 'customer',
    demoExpiresAt: new Date(Date.now() - 3_600_000),
  });
  await db.insert(orders).values({
    code: 'RR23456789',
    userId: 'demo-cust-expired',
    raceDayId: day!.id,
    status: 'cancelled',
    currency: 'JPY',
    totalMinor: 5000,
    locale: 'en',
    expiresAt: new Date(Date.now() - 3_600_000),
    isDemo: true,
  });
  await db.execute(sql`
    INSERT INTO settings (key, value, version)
    VALUES ('hold_minutes', '25'::jsonb, 2)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, version = EXCLUDED.version
  `);
  return { db };
}

describe('demo reset API route when DEMO_MODE is off', () => {
  it('returns 404 for /api/internal/jobs/demo-reset even with valid JOBS_SECRET', async () => {
    const { db } = await seedDemoState();
    const res = await handleDemoResetRequest(
      new Request('http://localhost/api/internal/jobs/demo-reset', {
        method: 'POST',
        headers: { authorization: `Bearer ${JOBS_SECRET}` },
      }),
      { db, secret: JOBS_SECRET, demoMode: false },
    );
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await db.select().from(orders)).toHaveLength(1);
    expect(await db.select().from(users)).toHaveLength(1);
  });

  it('returns 404 for /api/internal/jobs?task=demo-reset even with valid JOBS_SECRET', async () => {
    const { db } = await seedDemoState();
    const res = await handleJobsRequest(
      new Request('http://localhost/api/internal/jobs?task=demo-reset', {
        method: 'POST',
        headers: { authorization: `Bearer ${JOBS_SECRET}` },
      }),
      { db, secret: JOBS_SECRET, demoMode: false, jobsDeps: { handlers: noopHandlers } },
    );
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await db.select().from(orders)).toHaveLength(1);
    expect(await db.select().from(users)).toHaveLength(1);
  });
});

describe('demo reset status and scheduler idempotency (DM-5, OP-4)', () => {
  it('exposes GET lastResetAt and skips duplicate scheduler POSTs on the same UTC day', async () => {
    const { db } = await seedDemoState();
    const disabledStatus = await handleDemoResetStatusRequest(
      new Request('http://localhost/api/internal/jobs/demo-reset', { headers: { authorization: `Bearer ${JOBS_SECRET}` } }),
      { db, secret: JOBS_SECRET, demoMode: false },
    );
    expect(disabledStatus.status).toBe(404);

    const badAuth = await handleDemoResetStatusRequest(
      new Request('http://localhost/api/internal/jobs/demo-reset', { headers: { authorization: 'Bearer short' } }),
      { db, secret: JOBS_SECRET, demoMode: true },
    );
    expect(badAuth.status).toBe(401);

    const before = await handleDemoResetStatusRequest(
      new Request('http://localhost/api/internal/jobs/demo-reset', { headers: { authorization: `Bearer ${JOBS_SECRET}` } }),
      { db, secret: JOBS_SECRET, demoMode: true },
    );
    expect(before.status).toBe(200);
    expect(await before.json()).toEqual({ lastResetAt: null });

    const firstPost = await handleDemoResetRequest(
      new Request('http://localhost/api/internal/jobs/demo-reset', {
        method: 'POST',
        headers: { authorization: `Bearer ${JOBS_SECRET}`, 'x-rr-scheduler': '1' },
      }),
      { db, secret: JOBS_SECRET, demoMode: true, dataDir: null },
    );
    expect(firstPost.status).toBe(200);

    const after = await handleDemoResetStatusRequest(
      new Request('http://localhost/api/internal/jobs/demo-reset', { headers: { authorization: `Bearer ${JOBS_SECRET}` } }),
      { db, secret: JOBS_SECRET, demoMode: true },
    );
    const afterBody = (await after.json()) as { lastResetAt: string | null };
    expect(typeof afterBody.lastResetAt).toBe('string');

    const secondPost = await handleDemoResetRequest(
      new Request('http://localhost/api/internal/jobs/demo-reset', {
        method: 'POST',
        headers: { authorization: `Bearer ${JOBS_SECRET}`, 'x-rr-scheduler': '1' },
      }),
      { db, secret: JOBS_SECRET, demoMode: true, dataDir: null },
    );
    expect(secondPost.status).toBe(200);
    expect(await secondPost.json()).toMatchObject({ skipped: true, lastResetAt: afterBody.lastResetAt });
  });
});

describe('demo reset onRestored callback', () => {
  it('calls onRestored only after a successful restore and never on refusal or skip', async () => {
    const { db } = await seedDemoState();
    const onRestored = vi.fn();
    const baseDeps = { db, secret: JOBS_SECRET, demoMode: true, dataDir: null, onRestored };
    const post = (headers: Record<string, string>) =>
      new Request('http://localhost/api/internal/jobs/demo-reset', { method: 'POST', headers });

    const disabled = await handleDemoResetRequest(
      post({ authorization: `Bearer ${JOBS_SECRET}` }),
      { ...baseDeps, demoMode: false },
    );
    expect(disabled.status).toBe(404);
    expect(onRestored).not.toHaveBeenCalled();

    const wrongBearer = await handleDemoResetRequest(
      post({ authorization: 'Bearer wrong-secret' }),
      baseDeps,
    );
    expect(wrongBearer.status).toBe(401);
    expect(onRestored).not.toHaveBeenCalled();

    await db.execute(sql`
      INSERT INTO settings (key, value, version, updated_at)
      VALUES (
        'demo_reset_lock',
        jsonb_build_object(
          'runId', 'other-run',
          'lockedUntil', (clock_timestamp() + interval '10 minutes')::text
        ),
        1,
        clock_timestamp()
      )
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = clock_timestamp()
    `);
    const locked = await handleDemoResetRequest(
      post({ authorization: `Bearer ${JOBS_SECRET}` }),
      baseDeps,
    );
    expect(locked.status).toBe(409);
    expect(await locked.json()).toMatchObject({ error: 'ALREADY_RUNNING' });
    expect(onRestored).not.toHaveBeenCalled();

    await db.execute(sql`DELETE FROM settings WHERE key = 'demo_reset_lock'`);
    const restored = await handleDemoResetRequest(
      post({ authorization: `Bearer ${JOBS_SECRET}` }),
      baseDeps,
    );
    expect(restored.status).toBe(200);
    expect(onRestored).toHaveBeenCalledTimes(1);

    const skipped = await handleDemoResetRequest(
      post({ authorization: `Bearer ${JOBS_SECRET}`, 'x-rr-scheduler': '1' }),
      baseDeps,
    );
    expect(skipped.status).toBe(200);
    expect(await skipped.json()).toMatchObject({ skipped: true });
    expect(onRestored).toHaveBeenCalledTimes(1);
  });
});
