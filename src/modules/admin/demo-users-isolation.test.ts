import { sql } from 'drizzle-orm';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { getAdminOverview, listAdminUsers, readUserRole } from '@/modules/admin';
import { REDACTED_EMAIL } from '@/modules/demo';
import type { Viewer } from '@/modules/identity';
import { createResaleListing, getAdminResaleListing, listAdminResaleListings } from '@/modules/resale';
import { buyReservedTicket, seedResaleWorld } from '@/modules/resale/resale-test-fixtures';

const DEMO_ADMIN: Viewer = {
  id: 'demo-admin-1', name: 'Demo Admin One', email: 'demo-admin-1@demo.invalid',
  emailVerified: true, role: 'admin', locale: 'en', isDemo: true, demoKind: 'admin',
};
const REAL_ADMIN: Viewer = {
  id: 'real-admin', name: 'Alice RealAdmin', email: 'alice-real@example.com',
  emailVerified: true, role: 'admin', locale: 'vi', isDemo: false,
};

let db: Db;

async function seedIsolationUsers(target: Db): Promise<void> {
  const future = new Date(Date.now() + 86_400_000);
  await target.insert(users).values([
    { id: 'real-admin', name: 'Alice RealAdmin', email: 'alice-real@example.com', emailVerified: true, role: 'admin', locale: 'vi', isDemo: false },
    { id: 'real-gate', name: 'Bob RealGate', email: 'bob-real@example.com', emailVerified: false, role: 'gate', locale: 'ja', isDemo: false },
    { id: 'real-cust', name: 'Carol RealCust', email: 'carol-real@example.com', emailVerified: false, role: 'customer', locale: 'vi', isDemo: false },
    { id: 'demo-admin-1', name: 'Demo Admin One', email: 'demo-admin-1@demo.invalid', emailVerified: true, role: 'admin', locale: 'en', isDemo: true, demoKind: 'admin', demoExpiresAt: future },
    { id: 'demo-admin-2', name: 'Demo Admin Two', email: 'demo-admin-2@demo.invalid', emailVerified: true, role: 'admin', locale: 'en', isDemo: true, demoKind: 'admin', demoExpiresAt: future },
    { id: 'demo-gate-1', name: 'Demo Gate', email: 'demo-gate@demo.invalid', emailVerified: true, role: 'gate', locale: 'en', isDemo: true, demoKind: 'gate', demoExpiresAt: future },
    { id: 'demo-cust-1', name: 'Demo Customer', email: 'demo-cust@demo.invalid', emailVerified: true, role: 'customer', locale: 'en', isDemo: true, demoKind: 'customer', demoExpiresAt: future },
  ]);
}

beforeEach(async () => {
  vi.stubEnv('DEMO_MODE', 'true');
  db = await createTestDb();
});

it('P1-2: returns only demo users with zero real user fields leaked in JSON', async () => {
    await seedIsolationUsers(db);
    const res = await listAdminUsers(db, DEMO_ADMIN);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.total).toBe(4);
    expect(res.value.items.map((u) => u.id).sort()).toEqual([
      'demo-admin-1', 'demo-admin-2', 'demo-cust-1', 'demo-gate-1',
    ]);
    const raw = JSON.stringify(res.value);
    for (const forbidden of [
      'real-admin', 'Alice RealAdmin', 'alice-real@example.com',
      'real-gate', 'Bob RealGate', 'bob-real@example.com',
      'real-cust', 'Carol RealCust', 'carol-real@example.com',
      '"vi"', '"ja"', 'false',
    ]) {
      expect(raw).not.toContain(forbidden);
    }
  });

  it('filters search queries and roles strictly to demo users and counts only demo totals', async () => {
    await seedIsolationUsers(db);
    expect(await listAdminUsers(db, DEMO_ADMIN, { q: 'Alice RealAdmin' })).toMatchObject({ ok: true, value: { total: 0, items: [] } });
    expect(await listAdminUsers(db, DEMO_ADMIN, { q: 'alice-real@example.com' })).toMatchObject({ ok: true, value: { total: 0, items: [] } });

    const admins = await listAdminUsers(db, DEMO_ADMIN, { role: 'admin' });
    expect(admins.ok && admins.value.total).toBe(2);
    expect(admins.ok && admins.value.items.map((u) => u.id).sort()).toEqual(['demo-admin-1', 'demo-admin-2']);

    const gates = await listAdminUsers(db, DEMO_ADMIN, { role: 'gate' });
    expect(gates.ok && gates.value.total).toBe(1);
    expect(gates.ok && gates.value.items.map((u) => u.id)).toEqual(['demo-gate-1']);

    const customers = await listAdminUsers(db, DEMO_ADMIN, { role: 'customer' });
    expect(customers.ok && customers.value.total).toBe(1);
    expect(customers.ok && customers.value.items.map((u) => u.id)).toEqual(['demo-cust-1']);
  });

  it('isolates adminCount for demo admin and keeps DM-2 exclusion for real admin', async () => {
    await seedIsolationUsers(db);
    const demoView = await listAdminUsers(db, DEMO_ADMIN);
    expect(demoView.ok && demoView.value.adminCount).toBe(2);

    const realView = await listAdminUsers(db, REAL_ADMIN);
    expect(realView.ok && realView.value.adminCount).toBe(1);
    expect(realView.ok && realView.value.total).toBe(7);
  });

  it('counts only demo users in getAdminOverview for demo admin and all users for real admin', async () => {
    await seedIsolationUsers(db);
    const demoOverview = await getAdminOverview(db, DEMO_ADMIN);
    expect(demoOverview.ok && demoOverview.value.userCounts).toEqual({ customer: 1, gate: 1, admin: 2 });

    const realOverview = await getAdminOverview(db, REAL_ADMIN);
    expect(realOverview.ok && realOverview.value.userCounts).toEqual({ customer: 2, gate: 2, admin: 3 });
  });

  it('returns null from readUserRole for real users when called by demo admin', async () => {
    await seedIsolationUsers(db);
    expect(await readUserRole(db, DEMO_ADMIN, 'real-admin')).toBeNull();
    expect(await readUserRole(db, DEMO_ADMIN, 'real-gate')).toBeNull();
    expect(await readUserRole(db, DEMO_ADMIN, 'real-cust')).toBeNull();
    expect(await readUserRole(db, DEMO_ADMIN, 'demo-gate-1')).toBe('gate');
    expect(await readUserRole(db, REAL_ADMIN, 'real-gate')).toBe('gate');
  });

  it('redacts sellerEmail for demo admin unless both seller and listing are demo', async () => {
    const fx = await seedResaleWorld(db);
    const demoAdmin: Viewer = {
      id: fx.demoAdmin, name: 'Demo Admin', email: 'dadmin@demo.royal-racing.invalid',
      emailVerified: true, role: 'admin', locale: 'en', isDemo: true, demoKind: 'admin',
    };
    const realAdmin: Viewer = {
      id: fx.admin, name: 'Real Admin', email: 'admin@example.com',
      emailVerified: true, role: 'admin', locale: 'en', isDemo: false,
    };

    const demoBought1 = await buyReservedTicket(db, { userId: fx.demoSeller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });
    const demoBought2 = await buyReservedTicket(db, { userId: fx.demoSeller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[1]!] });
    const realBought = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[2]!] });

    const lDemoBoth = await createResaleListing(db, { actorId: fx.demoSeller, ticketCode: demoBought1.ticketCodes[0]!, askPriceMinor: 8_000 });
    const lDemoSellerRealFlag = await createResaleListing(db, { actorId: fx.demoSeller, ticketCode: demoBought2.ticketCodes[0]!, askPriceMinor: 8_000 });
    const lRealSellerDemoFlag = await createResaleListing(db, { actorId: fx.seller, ticketCode: realBought.ticketCodes[0]!, askPriceMinor: 8_000 });
    if (!lDemoBoth.ok || !lDemoSellerRealFlag.ok || !lRealSellerDemoFlag.ok) {
      throw new Error('listing setup failed');
    }

    await db.execute(sql`UPDATE resale_listings SET is_demo = false WHERE id = ${lDemoSellerRealFlag.value.id}`);
    await db.execute(sql`UPDATE resale_listings SET is_demo = true WHERE id = ${lRealSellerDemoFlag.value.id}`);

    const listDemo = await listAdminResaleListings(db, demoAdmin);
    expect(listDemo.ok).toBe(true);
    if (!listDemo.ok) return;
    const byId = new Map(listDemo.value.items.map((item) => [item.id, item]));
    expect(byId.get(lDemoBoth.value.id)?.sellerEmail).toBe('dseller@demo.royal-racing.invalid');
    expect(byId.get(lDemoSellerRealFlag.value.id)?.sellerEmail).toBe(REDACTED_EMAIL);
    expect(byId.get(lRealSellerDemoFlag.value.id)?.sellerEmail).toBe(REDACTED_EMAIL);

    const dBoth = await getAdminResaleListing(db, demoAdmin, lDemoBoth.value.id);
    const dSellerRealFlag = await getAdminResaleListing(db, demoAdmin, lDemoSellerRealFlag.value.id);
    const dRealSellerDemoFlag = await getAdminResaleListing(db, demoAdmin, lRealSellerDemoFlag.value.id);
    expect(dBoth.ok && dBoth.value?.sellerEmail).toBe('dseller@demo.royal-racing.invalid');
    expect(dSellerRealFlag.ok && dSellerRealFlag.value?.sellerEmail).toBe(REDACTED_EMAIL);
    expect(dRealSellerDemoFlag.ok && dRealSellerDemoFlag.value?.sellerEmail).toBe(REDACTED_EMAIL);

    const rSellerRealFlag = await getAdminResaleListing(db, realAdmin, lDemoSellerRealFlag.value.id);
    expect(rSellerRealFlag.ok && rSellerRealFlag.value?.sellerEmail).toBe('dseller@demo.royal-racing.invalid');
  });
