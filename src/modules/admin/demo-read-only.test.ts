import { sql } from 'drizzle-orm';
import { beforeEach, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { orders, outbox, payments, raceDays, raceDayStands, refunds, seats, stands, users, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { enableDemoModeForTest } from '@/modules/demo/demo-test-fixtures';
import {
  adminCancelRaceDay,
  adminRefundOrder,
  adminRetryDeadJob,
  adminRetryFailedRefund,
  changeRole,
  checkRoleChange,
  commitCsvImport,
  createAdminHorse,
  createAdminJockey,
  createAdminVenue,
  createAdminVenueEvent,
  listAdminUsers,
  previewCsvImport,
  updateAdminHorse,
  updateAdminJockey,
  updateAdminVenue,
  updateAdminVenueEvent,
} from '@/modules/admin';
import type { Viewer } from '@/modules/identity';

enableDemoModeForTest();
import { OUTBOX_MAX_ATTEMPTS } from '@/modules/outbox';
import { createSimulatorGateway, settlePayment } from '@/modules/payments';

const DEMO_ADMIN: Viewer = {
  id: 'demo-admin', name: 'Demo Admin', email: 'demo-admin@demo.invalid',
  emailVerified: true, role: 'admin', locale: 'en', isDemo: true, demoKind: 'admin',
};
const REAL_ADMIN: Viewer = {
  id: 'real-admin', name: 'Real Admin', email: 'real-admin@example.com',
  emailVerified: true, role: 'admin', locale: 'en', isDemo: false,
};
const REAL_CUSTOMER: Viewer = {
  id: 'real-cust', name: 'Real Customer', email: 'real-cust@example.com',
  emailVerified: true, role: 'customer', locale: 'en', isDemo: false,
};
const GATEWAYS = { simulator: createSimulatorGateway({ secret: 's'.repeat(32), siteUrl: 'http://127.0.0.1:3100' }) };

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await db.insert(users).values([
    { id: REAL_ADMIN.id, name: REAL_ADMIN.name, email: REAL_ADMIN.email, emailVerified: true, role: 'admin', isDemo: false },
    { id: DEMO_ADMIN.id, name: DEMO_ADMIN.name, email: DEMO_ADMIN.email, emailVerified: true, role: 'admin', isDemo: true, demoKind: 'admin', demoExpiresAt: new Date(Date.now() + 86_400_000) },
    { id: REAL_CUSTOMER.id, name: REAL_CUSTOMER.name, email: REAL_CUSTOMER.email, emailVerified: true, role: 'customer', isDemo: false },
  ]);
});

async function seedRealOrderWorld() {
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo', nameEn: 'Tokyo', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
    lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left', disciplines: ['gallop'],
    organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [stand] = await db.insert(stands).values({ venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 10, covered: true, trackView: 'finish' }).returning();
  const [seat1] = await db.insert(seats).values([{ standId: stand!.id, block: 1, row: 'A', number: 1, type: 'standard' }]).returning();
  const [day] = await db.insert(raceDays).values({
    slug: 'tokyo-real', venueId: venue!.id, onDate: '2027-06-06',
    firstRaceAt: new Date(Date.now() + 14 * 86_400_000), status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  await db.insert(raceDayStands).values({ raceDayId: day!.id, standId: stand!.id, venueId: venue!.id, priceMinor: 10000, currency: 'JPY' });

  const [ord] = await db.insert(orders).values({
    code: 'RR98765432', userId: REAL_CUSTOMER.id, raceDayId: day!.id, status: 'pending',
    currency: 'JPY', totalMinor: 10000, locale: 'en', expiresAt: new Date(Date.now() + 600_000), isDemo: false,
  }).returning();
  await db.execute(sql`INSERT INTO order_items (order_id, race_day_id, seat_id, stand_id, price_minor, currency) VALUES (${ord!.id}, ${day!.id}, ${seat1!.id}, ${stand!.id}, 10000, 'JPY')`);
  await db.execute(sql`INSERT INTO seat_claims (race_day_id, seat_id, user_id, order_id, state, expires_at) VALUES (${day!.id}, ${seat1!.id}, ${REAL_CUSTOMER.id}, ${ord!.id}, 'held', clock_timestamp() + interval '10 minutes')`);
  const [pay] = await db.insert(payments).values({
    orderId: ord!.id, gateway: 'simulator', gatewayRef: 's-real', amountMinor: 10000, currency: 'JPY', status: 'open',
  }).returning();
  await settlePayment(db, { gateway: 'simulator', eventId: 'e-real', gatewayRef: 's-real', type: 'succeeded', amountMinor: 10000, currency: 'JPY', chargeRef: 'ch-real', paidAt: new Date() });
  const [realRef] = await db.insert(refunds).values({ paymentId: pay!.id, orderId: ord!.id, amountMinor: 1000, reason: 'admin', key: 'rf-real', status: 'failed' }).returning();
  const [realJob] = await db.insert(outbox).values({ kind: 'order_paid_mail', payload: { orderId: ord!.id }, dedupeKey: 'dead-real', attempts: OUTBOX_MAX_ATTEMPTS }).returning();
  return { day: day!, ord: ord!, realRef: realRef!, realJob: realJob! };
}

it('DM-1: checkRoleChange refuses demo admins with DEMO_READ_ONLY and ignores demo admins for LAST_ADMIN', async () => {
  expect(
    await checkRoleChange(db, DEMO_ADMIN, { userId: REAL_ADMIN.id, role: 'customer', expectedRole: 'admin' }),
  ).toEqual({ ok: false, error: 'DEMO_READ_ONLY' });

  expect(
    await checkRoleChange(db, REAL_ADMIN, { userId: REAL_ADMIN.id, role: 'customer', expectedRole: 'admin' }),
  ).toEqual({ ok: false, error: 'LAST_ADMIN' });

  expect(
    await checkRoleChange(db, REAL_CUSTOMER, { userId: REAL_ADMIN.id, role: 'customer', expectedRole: 'admin' }),
  ).toEqual({ ok: false, error: 'FORBIDDEN' });
});

it('DM-2: listAdminUsers excludes demo admins from adminCount', async () => {
  const res = await listAdminUsers(db, REAL_ADMIN);
  expect(res.ok).toBe(true);
  if (!res.ok) return;
  expect(res.value.adminCount).toBe(1);
  expect(res.value.total).toBe(3);
});

it('DEMO_READ_ONLY: every refused demo admin action returns DEMO_READ_ONLY while non-admins get FORBIDDEN', async () => {
  const world = await seedRealOrderWorld();
  const readOnly = { ok: false, error: 'DEMO_READ_ONLY' };
  const none = {} as never;

  expect(await changeRole(db, DEMO_ADMIN, { userId: REAL_CUSTOMER.id, role: 'admin' })).toEqual(readOnly);
  expect(await changeRole(db, REAL_CUSTOMER, { userId: REAL_CUSTOMER.id, role: 'admin' })).toEqual({ ok: false, error: 'FORBIDDEN' });

  expect(await adminRefundOrder(db, DEMO_ADMIN, { orderId: world.ord.id, expectedAmountMinor: 10000, note: 'nope' })).toEqual(readOnly);
  expect(await adminCancelRaceDay(db, DEMO_ADMIN, { raceDayId: world.day.id, confirmVenueName: 'Tokyo', note: 'nope' })).toEqual(readOnly);
  expect(await adminRetryFailedRefund(db, DEMO_ADMIN, world.realRef.id, GATEWAYS)).toEqual(readOnly);
  expect(await adminRetryDeadJob(db, DEMO_ADMIN, world.realJob.id, GATEWAYS)).toEqual(readOnly);

  expect(await createAdminVenue(db, DEMO_ADMIN, none)).toEqual(readOnly);
  expect(await updateAdminVenue(db, DEMO_ADMIN, none)).toEqual(readOnly);
  expect(await createAdminVenueEvent(db, DEMO_ADMIN, none)).toEqual(readOnly);
  expect(await updateAdminVenueEvent(db, DEMO_ADMIN, none)).toEqual(readOnly);
  expect(await createAdminHorse(db, DEMO_ADMIN, none)).toEqual(readOnly);
  expect(await updateAdminHorse(db, DEMO_ADMIN, none)).toEqual(readOnly);
  expect(await createAdminJockey(db, DEMO_ADMIN, none)).toEqual(readOnly);
  expect(await updateAdminJockey(db, DEMO_ADMIN, none)).toEqual(readOnly);
  expect(await previewCsvImport(db, DEMO_ADMIN, none)).toEqual(readOnly);
  expect(await commitCsvImport(db, DEMO_ADMIN, none)).toEqual(readOnly);

  expect(await createAdminHorse(db, REAL_CUSTOMER, none)).toEqual({ ok: false, error: 'FORBIDDEN' });
});
