import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestDb } from '@/db/testing';
import {
  getAdminOrderDetail,
  getSettings,
  listAdminOrders,
  listAdminUsers,
  listAudit,
  readSettingsSnapshot,
  updateSettings,
} from '@/modules/admin';
import { REDACTED_EMAIL, REDACTED_VALUE } from '@/modules/demo';
import type { Viewer } from '@/modules/identity';
import { createPackage, listAdminPackages } from '@/modules/packages';
import { createResaleListing, listActiveResaleByOrder } from '@/modules/resale';
import { buyReservedTicket, seedResaleWorld } from '@/modules/resale/resale-test-fixtures';

const ORIGINAL_DEMO_MODE = process.env.DEMO_MODE;

function viewerOf(id: string, role: 'admin' | 'customer', isDemo: boolean): Viewer {
  return {
    id,
    name: isDemo ? 'Demo Admin' : 'Real Admin',
    email: `${id}@example.test`,
    emailVerified: true,
    role,
    locale: 'en',
    isDemo,
    demoKind: isDemo ? role : null,
  };
}

beforeEach(() => {
  process.env.DEMO_MODE = 'true';
});

afterEach(() => {
  if (ORIGINAL_DEMO_MODE === undefined) delete process.env.DEMO_MODE;
  else process.env.DEMO_MODE = ORIGINAL_DEMO_MODE;
});

describe('demo admin isolation', () => {
  it('limits demo admin to demo users, demo audit rows, and redacted real order PII', async () => {
    const db = await createTestDb();
    const world = await seedResaleWorld(db);
    const demoAdmin = viewerOf(world.demoAdmin, 'admin', true);
    const realPurchase = await buyReservedTicket(db, {
      userId: world.seller,
      raceDayId: world.raceDayId,
      seatIds: [world.finishSeats[0]!],
    });
    const usersRes = await listAdminUsers(db, demoAdmin);
    expect(usersRes.ok).toBe(true);
    if (usersRes.ok) {
      expect(usersRes.value.items.some((u) => u.email === 'secret-seller@example.com')).toBe(false);
    }
    const ordersRes = await listAdminOrders(db, demoAdmin, { q: 'secret-seller@example.com' });
    expect(ordersRes.ok).toBe(true);
    if (ordersRes.ok) expect(ordersRes.value.items).toHaveLength(0);

    const detailRes = await getAdminOrderDetail(db, demoAdmin, realPurchase.orderCode);
    expect(detailRes.ok).toBe(true);
    if (detailRes.ok && detailRes.value) {
      expect(detailRes.value.demoProtected).toBe(true);
      expect(detailRes.value.buyer.email).toBe(REDACTED_EMAIL);
      expect(detailRes.value.buyer.name).toBe(REDACTED_VALUE);
      expect(detailRes.value.buyer.id).toBeNull();
    }
    const auditRes = await listAudit(db, demoAdmin);
    expect(auditRes.ok).toBe(true);
    if (auditRes.ok) expect(auditRes.value.items).toHaveLength(0);
  });
});

it('blocks demo admin from overwriting global settings via updateSettings', async () => {
  const db = await createTestDb();
  const world = await seedResaleWorld(db);
  const realAdmin = viewerOf(world.admin, 'admin', false);
  const demoAdmin = viewerOf(world.demoAdmin, 'admin', true);

  const before = await readSettingsSnapshot(db);
  const res = await updateSettings(db, demoAdmin, {
    expectedVersion: before.version,
    values: {
      ...before.values,
      holdMinutes: 5,
      ticketsPerDay: 1,
      refundPartialBps: 0,
    },
  });
  const afterReal = await getSettings(db, realAdmin);
  expect(res.ok).toBe(false);
  expect(afterReal.ok && afterReal.value.values.ticketsPerDay).toBe(before.values.ticketsPerDay);
  expect(afterReal.ok && afterReal.value.values.refundPartialBps).toBe(before.values.refundPartialBps);
});

it('prefixes demo admin package slugs so real admin slugs remain unblocked', async () => {
  const db = await createTestDb();
  const world = await seedResaleWorld(db);
  const realAdmin = viewerOf(world.admin, 'admin', false);
  const demoAdmin = viewerOf(world.demoAdmin, 'admin', true);

  const demoCreate = await createPackage(db, demoAdmin, {
    slug: 'spring-classic-2027',
    venueId: world.venueId,
    nameEn: 'Squatted',
    nameJa: '予約',
    nameVi: 'Chiem',
    discountBps: 1000,
  });
  expect(demoCreate.ok).toBe(true);
  if (demoCreate.ok) expect(demoCreate.value.slug).toBe('demo-spring-classic-2027');

  const alreadyPrefixed = await createPackage(db, demoAdmin, {
    slug: 'demo-autumn-cup',
    venueId: world.venueId,
    nameEn: 'Prefixed',
    nameJa: '予約済み',
    nameVi: 'Co tien to',
    discountBps: 1000,
  });
  expect(alreadyPrefixed.ok).toBe(true);
  if (alreadyPrefixed.ok) expect(alreadyPrefixed.value.slug).toBe('demo-autumn-cup');

  const tooLongForPrefix = await createPackage(db, demoAdmin, {
    slug: 'a'.repeat(97),
    venueId: world.venueId,
    nameEn: 'Too Long',
    nameJa: '長すぎ',
    nameVi: 'Qua dai',
    discountBps: 1000,
  });
  expect(tooLongForPrefix).toEqual({ ok: false, error: 'INVALID_INPUT' });

  const realList = await listAdminPackages(db, realAdmin);
  expect(realList.ok && realList.value.some((p) => p.slug === 'spring-classic-2027')).toBe(false);

  const realReserved = await createPackage(db, realAdmin, {
    slug: 'demo-reserved-attempt',
    venueId: world.venueId,
    nameEn: 'Reserved',
    nameJa: '予約禁止',
    nameVi: 'Cam dung',
    discountBps: 1000,
  });
  expect(realReserved).toEqual({ ok: false, error: 'RESERVED_DEMO_SLUG' });

  const realCreate = await createPackage(db, realAdmin, {
    slug: 'spring-classic-2027',
    venueId: world.venueId,
    nameEn: 'Real Package',
    nameJa: '公式パック',
    nameVi: 'Gói thật',
    discountBps: 1000,
  });
  expect(realCreate.ok).toBe(true);
});

it('hides real order resale status and askPriceMinor from demo admin in listActiveResaleByOrder', async () => {
  const db = await createTestDb();
  const world = await seedResaleWorld(db);
  const demoAdmin = viewerOf(world.demoAdmin, 'admin', true);
  const realPurchase = await buyReservedTicket(db, {
    userId: world.seller,
    raceDayId: world.raceDayId,
    seatIds: [world.finishSeats[0]!],
  });
  const listed = await createResaleListing(db, {
    actorId: world.seller,
    ticketCode: realPurchase.ticketCodes[0]!,
    askPriceMinor: 8_500,
  });
  expect(listed.ok).toBe(true);

  const leaked = await listActiveResaleByOrder(db, demoAdmin, realPurchase.orderId);
  expect(leaked.ok).toBe(true);
  expect(leaked.ok ? leaked.value.size : 0).toBe(0);
});
