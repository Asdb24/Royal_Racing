import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import {
  orders,
  outbox,
  payments,
  raceDays,
  raceDayStands,
  seatClaims,
  seats,
  stands,
  users,
  venues,
} from '@/db/schema';
import { createTestDbWithClient } from '@/db/testing';
import { holdSeats } from '@/modules/booking';
import { createAuth } from './auth';
import { getSharedAuth } from './runtime';

const TEST_SECRET = 'delete-test-secret-0123456789abcdefgh';
const SITE_URL = 'http://localhost:3000';
const PASSWORD = 'strong-password-123';

async function seedBookingWorld(db: Db) {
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
  const [stand] = await db
    .insert(stands)
    .values({ venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 20, covered: true, trackView: 'finish' })
    .returning();
  const [seat1, seat2] = await db
    .insert(seats)
    .values([
      { standId: stand!.id, block: 1, row: 'E', number: 8, type: 'standard' },
      { standId: stand!.id, block: 1, row: 'E', number: 9, type: 'standard' },
    ])
    .returning();
  const [day] = await db
    .insert(raceDays)
    .values({
      slug: 'tokyo-2027-05-30',
      venueId: venue!.id,
      onDate: '2027-05-30',
      firstRaceAt: new Date(Date.now() + 86_400_000),
      status: 'on_sale',
      dateStatus: 'confirmed',
    })
    .returning();
  await db.insert(raceDayStands).values({
    raceDayId: day!.id,
    standId: stand!.id,
    venueId: venue!.id,
    priceMinor: 30000,
    currency: 'JPY',
  });
  return { raceDayId: day!.id, seat1: seat1!.id, seat2: seat2!.id };
}

function cookieHeader(res: Response): Headers {
  const raw = res.headers.getSetCookie?.() ?? [];
  return new Headers({ cookie: raw.map((entry) => entry.split(';')[0]).join('; ') });
}

function createDeleteHarness(db: Db) {
  const pending: Promise<void>[] = [];
  const auth = createAuth({
    db,
    secret: TEST_SECRET,
    siteUrl: SITE_URL,
    mailer: { async send() {} },
    background: (work) => {
      pending.push(work);
    },
  });
  const post = (path: string, body: Record<string, unknown>, headers?: HeadersInit) => {
    const merged = new Headers(headers);
    if (!merged.has('content-type')) merged.set('content-type', 'application/json');
    return auth.handler(
      new Request(`${SITE_URL}/api/auth${path}`, {
        method: 'POST',
        headers: merged,
        body: JSON.stringify(body),
      }),
    );
  };
  return {
    post,
    async flush() {
      await Promise.all(pending);
    },
  };
}

async function installFailingDeleteTrigger(client: { exec(q: string): Promise<unknown> }) {
  await client.exec(`
    CREATE OR REPLACE FUNCTION zz_fail_user_delete() RETURNS trigger AS $$
    BEGIN RAISE EXCEPTION 'simulated user delete failure'; END;
    $$ LANGUAGE plpgsql;
    CREATE TRIGGER zz_fail_user_delete
    BEFORE DELETE ON users FOR EACH ROW EXECUTE FUNCTION zz_fail_user_delete();
  `);
}

describe('identity atomic account deletion', () => {
  it('rolls back cleanly and keeps user able to hold seats when DELETE FROM users fails', async () => {
    const { db, client } = await createTestDbWithClient();
    const world = await seedBookingWorld(db);
    const h = createDeleteHarness(db);

    expect(
      (await h.post('/sign-up/email', { name: 'Alice', email: 'alice@example.com', password: PASSWORD })).status,
    ).toBe(200);
    await h.flush();
    await db.update(users).set({ emailVerified: true }).where(eq(users.email, 'alice@example.com'));
    const [alice] = await db.select().from(users).where(eq(users.email, 'alice@example.com'));

    const signInRes = await h.post('/sign-in/email', { email: 'alice@example.com', password: PASSWORD });
    expect(signInRes.status).toBe(200);
    expect(
      (await holdSeats(db, { userId: alice!.id, raceDayId: world.raceDayId, seatIds: [world.seat1], locale: 'en' })).ok,
    ).toBe(true);

    await installFailingDeleteTrigger(client);
    const delFail = await h.post('/delete-user', { password: PASSWORD }, cookieHeader(signInRes));
    expect(delFail.status).toBeGreaterThanOrEqual(500);
    expect(await db.select().from(users)).toHaveLength(1);
    expect(await db.select().from(seatClaims)).toHaveLength(1);
    expect((await db.select().from(orders))[0]?.status).toBe('pending');

    await db.execute(sql`DROP TRIGGER zz_fail_user_delete ON users`);
    await db.execute(sql`DROP FUNCTION zz_fail_user_delete()`);

    expect(
      (await holdSeats(db, { userId: alice!.id, raceDayId: world.raceDayId, seatIds: [world.seat2], locale: 'en' })).ok,
    ).toBe(true);

    const delOk = await h.post('/delete-user', { password: PASSWORD }, cookieHeader(signInRes));
    expect(delOk.status).toBe(200);
    expect(await db.select().from(seatClaims)).toHaveLength(0);
    const orderRows = await db.select().from(orders);
    expect(orderRows.every((o) => o.userId === null && o.status === 'cancelled')).toBe(true);
  });
});

describe('identity deletion via getSharedAuth()', () => {
  it('releases holds and expires open payments via real getSharedAuth() trigger without beforeDeleteUser', async () => {
    const { db } = await createTestDbWithClient();
    const world = await seedBookingWorld(db);
    const auth = getSharedAuth(db, { secret: TEST_SECRET, siteUrl: SITE_URL });
    const post = (path: string, body: Record<string, unknown>, headers?: HeadersInit) => {
      const merged = new Headers(headers);
      if (!merged.has('content-type')) merged.set('content-type', 'application/json');
      return auth.handler(
        new Request(`${SITE_URL}/api/auth${path}`, {
          method: 'POST',
          headers: merged,
          body: JSON.stringify(body),
        }),
      );
    };

    expect(
      (await post('/sign-up/email', { name: 'Bob', email: 'bob@example.com', password: PASSWORD })).status,
    ).toBe(200);
    await db.update(users).set({ emailVerified: true }).where(eq(users.email, 'bob@example.com'));
    const [bob] = await db.select().from(users).where(eq(users.email, 'bob@example.com'));
    const signInRes = await post('/sign-in/email', { email: 'bob@example.com', password: PASSWORD });
    expect(signInRes.status).toBe(200);

    const held = await holdSeats(db, {
      userId: bob!.id,
      raceDayId: world.raceDayId,
      seatIds: [world.seat1],
      locale: 'en',
    });
    expect(held.ok).toBe(true);
    if (!held.ok) return;

    const [pay] = await db
      .insert(payments)
      .values({
        orderId: held.value.orderId,
        gateway: 'simulator',
        gatewayRef: 'sim_del_open_1',
        amountMinor: 30000,
        currency: 'JPY',
        status: 'open',
      })
      .returning();

    const delRes = await post('/delete-user', { password: PASSWORD }, cookieHeader(signInRes));
    expect(delRes.status).toBe(200);
    expect(await db.select().from(users).where(eq(users.id, bob!.id))).toHaveLength(0);
    expect(await db.select().from(seatClaims)).toHaveLength(0);

    const [orderRow] = await db.select().from(orders).where(eq(orders.id, held.value.orderId));
    expect(orderRow?.userId).toBeNull();
    expect(orderRow?.status).toBe('cancelled');

    const [payRow] = await db.select().from(payments).where(eq(payments.id, pay!.id));
    expect(payRow?.status).toBe('expired');

    const outboxRows = await db.select().from(outbox);
    expect(outboxRows.some((r) => r.kind === 'expire_payment' && r.dedupeKey === `expire_payment:${pay!.id}`)).toBe(true);
  });
});
