import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { orders, raceDays, settings, users } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { changeRole, getAdminOrderDetail } from '@/modules/admin';
import {
  dbNow,
  seedBookingFixture,
  type BookingPgFixture,
} from '@/modules/booking/hold-test-fixtures';
import type { Viewer } from '@/modules/identity';
import { settlePayment } from '@/modules/payments';
import {
  holdAndCreatePayment,
  makeSucceededEvent,
  resetPhase4State,
} from '@/modules/payments/settle-test-fixtures';

const state: { db: Db | null; viewer: Viewer | null } = { db: null, viewer: null };

vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock('@/lib/page-data', () => ({ revalidateContentTags: vi.fn() }));
vi.mock('@/db/client', async () => {
  const actual = await vi.importActual<typeof import('@/db/client')>('@/db/client');
  return {
    ...actual,
    db: () => {
      if (!state.db) throw new Error('Test db not initialized');
      return state.db;
    },
  };
});
vi.mock('@/modules/identity', async () => {
  const actual = await vi.importActual<typeof import('@/modules/identity')>('@/modules/identity');
  return { ...actual, getViewer: async () => state.viewer };
});

import { refundOrderAction } from './refund-order-action';
import { saveSettingsAction } from './settings-actions';
import { INITIAL_ADMIN_ACTION_STATE } from './types';
import { changeUserRoleAction } from './users-actions';

let pgDb: PgTestDb;
let db: Db;
let fx: BookingPgFixture;

const admin: Viewer = {
  id: 'u-ops-admin',
  name: 'Ops Admin',
  email: 'ops-admin@example.com',
  emailVerified: true,
  role: 'admin',
  locale: 'en',
};
const customer: Viewer = {
  id: 'u-ops-cust',
  name: 'Ops Customer',
  email: 'ops-cust@example.com',
  emailVerified: true,
  role: 'customer',
  locale: 'en',
};

function makeForm(entries: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(entries)) fd.set(k, v);
  return fd;
}

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
  state.db = db;
});

afterAll(async () => {
  await pgDb.drop();
});

beforeEach(async () => {
  await resetPhase4State(db);
  await db.execute(sql`DELETE FROM settings`);
  fx = await seedBookingFixture(db, 2);
  const now = await dbNow(db);
  await db
    .update(raceDays)
    .set({ firstRaceAt: new Date(now.getTime() + 10 * 86_400_000), gateOpen: true })
    .where(eq(raceDays.id, fx.raceDayId));
  await db
    .insert(users)
    .values([admin, customer])
    .onConflictDoUpdate({ target: users.id, set: { role: sql`excluded.role` } });
});

describe('changeUserRoleAction', () => {
  it('returns ROLE_CHANGED on stale expectedRole and requires 2-step confirmation for admin role changes', async () => {
    expect(
      await changeRole(db, admin, { userId: customer.id, role: 'gate', expectedRole: 'admin' }),
    ).toEqual({ ok: false, error: 'ROLE_CHANGED' });

    state.viewer = admin;
    const warn = await changeUserRoleAction(
      INITIAL_ADMIN_ACTION_STATE,
      makeForm({
        locale: 'en',
        userId: customer.id,
        role: 'admin',
        expectedRole: 'customer',
      }),
    );
    expect(warn.status).toBe('warning');
    expect(warn.values?.pendingConfirmRole).toBe('admin');
    const [stillCust] = await db.select({ role: users.role }).from(users).where(eq(users.id, customer.id));
    expect(stillCust?.role).toBe('customer');

    const ok = await changeUserRoleAction(
      warn,
      makeForm({
        locale: 'en',
        userId: customer.id,
        role: 'admin',
        expectedRole: 'customer',
        confirmAdminChange: 'admin',
      }),
    );
    expect(ok.status).toBe('success');
    const [nowAdmin] = await db.select({ role: users.role }).from(users).where(eq(users.id, customer.id));
    expect(nowAdmin?.role).toBe('admin');
  });
});

describe('refundOrderAction', () => {
  it('returns updated refundPreview from refundOrderAction on AMOUNT_CHANGED', async () => {
    const held = await holdAndCreatePayment(db, fx, {
      userIndex: 0,
      seatIds: [fx.finishSeats[0]!],
      gatewayRef: 'ops_act_ref_1',
    });
    expect(
      await settlePayment(
        db,
        makeSucceededEvent({
          eventId: 'ev_ops_act_ref_1',
          gatewayRef: 'ops_act_ref_1',
          amountMinor: held.order.totalMinor,
        }),
      ),
    ).toBe('PAID');
    const [ord] = await db.select().from(orders).where(eq(orders.id, held.order.orderId));
    const detail = await getAdminOrderDetail(db, admin, ord!.code);
    if (!detail.ok || !detail.value) throw new Error('expected detail');

    state.viewer = admin;
    const res = await refundOrderAction(
      INITIAL_ADMIN_ACTION_STATE,
      makeForm({
        locale: 'en',
        orderId: String(ord!.id),
        orderCode: ord!.code,
        currency: ord!.currency,
        expectedAmountMinor: String(detail.value.refundPreview.amountMinor + 500),
        note: 'Verify updated preview',
      }),
    );
    expect(res.status).toBe('error');
    expect(res.values?.amountChanged).toBe('true');
    expect(res.refundPreview?.amountMinor).toBe(detail.value.refundPreview.amountMinor);
  });
});

describe('saveSettingsAction', () => {
  it('keeps values undefined on auth error and returns latestValues on STALE in settings-actions', async () => {
    state.viewer = customer;
    const unauth = await saveSettingsAction(
      INITIAL_ADMIN_ACTION_STATE,
      makeForm({ locale: 'en', version: '1', holdMinutes: '25' }),
    );
    expect(unauth.status).toBe('error');
    expect(unauth.values).toBeUndefined();

    await db.insert(settings).values({ key: 'hold_minutes', value: 18, version: 3 });
    state.viewer = admin;
    const stale = await saveSettingsAction(
      INITIAL_ADMIN_ACTION_STATE,
      makeForm({
        locale: 'en',
        version: '1',
        holdMinutes: '20',
        holdExtensions: '2',
        ticketsPerDay: '6',
        salesCloseMinutes: '30',
        transferExpiryHours: '48',
        waitlistOfferMinutes: '30',
        ballotClaimHours: '48',
        maxAlertsPerUser: '50',
        refundFullHours: '168',
        refundPartialHours: '48',
        refundPartialPercent: '50',
      }),
    );
    expect(stale.status).toBe('error');
    expect(stale.stale).toBe(true);
    expect(stale.latestValues).toHaveLength(11);
    expect(stale.latestValues?.[0]?.value).toBe('18');
  });
});
