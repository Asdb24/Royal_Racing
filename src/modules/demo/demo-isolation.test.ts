import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import type { Db } from '@/db/client';
import {
  checkIns,
  payments,
  raceDays,
  raceDayStands,
  seats,
  stands,
  tickets,
  users,
  venues,
} from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { holdSeats } from '@/modules/booking';
import { checkIn } from '@/modules/gate';
import { getSharedAuth } from '@/modules/identity';
import { settlePayment } from '@/modules/payments';
import { signInDemoRole } from './index';
import { enableDemoModeForTest } from './demo-test-fixtures';

enableDemoModeForTest();

const AUTH_SECRET = 'isolation-test-auth-secret-0123456789';
const SITE_URL = 'http://localhost:3220';
const TICKET_SECRET = 'isolation-test-ticket-secret-01234567';

async function seedGateWorld(db: Db) {
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo', nameEn: 'Tokyo', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
    lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left', disciplines: ['gallop'],
    organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [stand] = await db.insert(stands).values({ venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 10, covered: true, trackView: 'finish' }).returning();
  const [seatReal, seatDemo] = await db.insert(seats).values([
    { standId: stand!.id, block: 1, row: 'A', number: 1, type: 'standard' },
    { standId: stand!.id, block: 1, row: 'A', number: 2, type: 'standard' },
  ]).returning();
  const [day] = await db.insert(raceDays).values({
    slug: 'tokyo-open', venueId: venue!.id, onDate: '2027-05-30',
    firstRaceAt: new Date(Date.now() + 10 * 86_400_000), status: 'on_sale', gateOpen: true, dateStatus: 'confirmed',
  }).returning();
  await db.insert(raceDayStands).values({ raceDayId: day!.id, standId: stand!.id, venueId: venue!.id, priceMinor: 10000, currency: 'JPY' });

  const exp = new Date(Date.now() + 86_400_000);
  await db.insert(users).values([
    { id: 'real-buyer', name: 'Real Buyer', email: 'real-buyer@example.com', emailVerified: true, role: 'customer', isDemo: false },
    { id: 'real-gate', name: 'Real Gate', email: 'real-gate@example.com', emailVerified: true, role: 'gate', isDemo: false },
    { id: 'demo-buyer', name: 'Demo Buyer', email: 'demo-buyer@demo.invalid', emailVerified: true, role: 'customer', isDemo: true, demoKind: 'customer', demoExpiresAt: exp },
    { id: 'demo-gate', name: 'Demo Gate', email: 'demo-gate@demo.invalid', emailVerified: true, role: 'gate', isDemo: true, demoKind: 'gate', demoExpiresAt: exp },
    { id: 'demo-admin', name: 'Demo Admin', email: 'demo-admin@demo.invalid', emailVerified: true, role: 'admin', isDemo: true, demoKind: 'admin', demoExpiresAt: exp },
  ]);

  const hReal = await holdSeats(db, { userId: 'real-buyer', raceDayId: day!.id, seatIds: [seatReal!.id], locale: 'en' });
  const hDemo = await holdSeats(db, { userId: 'demo-buyer', raceDayId: day!.id, seatIds: [seatDemo!.id], locale: 'en' });
  if (!hReal.ok || !hDemo.ok) throw new Error('hold failed');
  await db.insert(payments).values([
    { orderId: hReal.value.orderId, gateway: 'simulator', gatewayRef: 'ref-real', amountMinor: 10000, currency: 'JPY', status: 'open' },
    { orderId: hDemo.value.orderId, gateway: 'simulator', gatewayRef: 'ref-demo', amountMinor: 10000, currency: 'JPY', status: 'open' },
  ]);
  await settlePayment(db, { gateway: 'simulator', eventId: 'ev-real', gatewayRef: 'ref-real', type: 'succeeded', amountMinor: 10000, currency: 'JPY', chargeRef: 'ch-real', paidAt: new Date() });
  await settlePayment(db, { gateway: 'simulator', eventId: 'ev-demo', gatewayRef: 'ref-demo', type: 'succeeded', amountMinor: 10000, currency: 'JPY', chargeRef: 'ch-demo', paidAt: new Date() });

  const allTickets = await db.select().from(tickets);
  return {
    dayId: day!.id,
    realTicket: allTickets.find((t) => t.orderId === hReal.value.orderId)!,
    demoTicket: allTickets.find((t) => t.orderId === hDemo.value.orderId)!,
  };
}

it('blocks demo gate and demo admin from checking in real customer tickets', async () => {
  const db = await createTestDb();
  const { dayId, realTicket, demoTicket } = await seedGateWorld(db);

  const byDemoGate = await checkIn(db, { code: realTicket.code, raceDayId: dayId, gate: 'Main', staffId: 'demo-gate', ticketSecret: TICKET_SECRET });
  expect(byDemoGate).toEqual({ ok: false, error: 'REAL_TICKET_FORBIDDEN' });

  const byDemoAdmin = await checkIn(db, { code: realTicket.code, raceDayId: dayId, gate: 'Main', staffId: 'demo-admin', ticketSecret: TICKET_SECRET });
  expect(byDemoAdmin).toEqual({ ok: false, error: 'REAL_TICKET_FORBIDDEN' });

  expect((await db.select().from(tickets).where(eq(tickets.id, realTicket.id)))[0]?.status).toBe('valid');
  expect(await db.select().from(checkIns)).toHaveLength(0);

  const demoCheck = await checkIn(db, { code: demoTicket.code, raceDayId: dayId, gate: 'Main', staffId: 'demo-gate', ticketSecret: TICKET_SECRET });
  expect(demoCheck.ok && demoCheck.value.status === 'ADMITTED').toBe(true);

  const realCheck = await checkIn(db, { code: realTicket.code, raceDayId: dayId, gate: 'Main', staffId: 'real-gate', ticketSecret: TICKET_SECRET });
  expect(realCheck.ok && realCheck.value.status === 'ADMITTED').toBe(true);
});

it('blocks demo accounts from password changes, email changes, and deletion via auth endpoints', async () => {
  const db = await createTestDb();
  const auth = getSharedAuth(db, { secret: AUTH_SECRET, siteUrl: SITE_URL });
  const c1 = await signInDemoRole(db, { demoMode: true, role: 'customer', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL, clientIp: '198.51.100.1' });
  const c2 = await signInDemoRole(db, { demoMode: true, role: 'customer', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL, clientIp: '198.51.100.2' });
  const a1 = await signInDemoRole(db, { demoMode: true, role: 'admin', locale: 'en', authSecret: AUTH_SECRET, siteUrl: SITE_URL, clientIp: '198.51.100.3' });
  if (!c1.ok || !c2.ok || !a1.ok) throw new Error('demo sign-in failed');

  const post = (session: { cookieName: string; signedCookieValue: string }, endpoint: string, body: Record<string, unknown>) =>
    auth.handler(
      new Request(`${SITE_URL}/api/auth${endpoint}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: SITE_URL,
          cookie: `${session.cookieName}=${session.signedCookieValue}`,
        },
        body: JSON.stringify(body),
      }),
    );

  for (const session of [c1.value, a1.value]) {
    expect((await post(session, '/delete-user', {})).status).toBe(403);
    expect((await post(session, '/change-password', { currentPassword: 'x', newPassword: 'new-strong-password' })).status).toBe(403);
    expect((await post(session, '/change-email', { newEmail: 'hijack@example.com' })).status).toBe(403);
  }
  expect(await db.select().from(users)).toHaveLength(3);

  const renameRes = await post(c1.value, '/update-user', { name: 'Custom Visitor One', locale: 'ja' });
  expect(renameRes.status).toBe(200);
  const allUsers = await db.select().from(users);
  expect(allUsers.find((u) => u.id === c1.value.userId)?.name).toBe('Custom Visitor One');
  expect(allUsers.find((u) => u.id === c2.value.userId)?.name).toBe('Demo Visitor');
});
