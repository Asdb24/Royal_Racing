import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { settings } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import type { Viewer } from '@/modules/identity';
import { advanceWaitlistForStand } from '@/modules/waitlist';
import { buyReservedSeats, seedWaitlistWorld, type WaitlistTestWorld } from '@/modules/waitlist/waitlist-test-fixtures';

const state: { db: Db | null; viewer: Viewer | null } = { db: null, viewer: null };

vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: vi.fn((url: string) => { throw new Error(`REDIRECT:${url}`); }) }));
vi.mock('@/db/client', async () => ({
  ...(await vi.importActual<typeof import('@/db/client')>('@/db/client')),
  db: () => state.db!,
}));
vi.mock('@/modules/identity', async () => ({
  ...(await vi.importActual<typeof import('@/modules/identity')>('@/modules/identity')),
  getViewer: async () => state.viewer,
}));
vi.mock('@/modules/payments/runtime', () => ({
  buildPaymentGateways: () => ({}),
}));

import {
  claimWaitlistOfferAction,
  joinWaitlistAction,
  leaveWaitlistAction,
} from './waitlist-actions';
import { loadCheckoutPageData } from '@/app/[locale]/checkout/[code]/checkout-data';

let db: Db;
let fx: WaitlistTestWorld;

beforeEach(async () => {
  db = await createTestDb();
  state.db = db;
  state.viewer = null;
  fx = await seedWaitlistWorld(db, { finishCapacity: 1 });
});

describe('waitlist server actions and hold serialization', () => {
  it('enforces auth, email verification, zod bounds, and bound-argument usage', async () => {
    expect(await joinWaitlistAction({ raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity: 1 }))
      .toEqual({ ok: false, error: { code: 'UNAUTHENTICATED' } });

    state.viewer = {
      id: fx.unverifiedUser, name: 'Unv', email: 'wl-unv@example.com',
      emailVerified: false, role: 'customer', locale: 'en',
    };
    expect(await joinWaitlistAction({ raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity: 1 }))
      .toEqual({ ok: false, error: { code: 'EMAIL_NOT_VERIFIED' } });

    state.viewer = {
      id: fx.users[1]!, name: 'U2', email: `${fx.users[1]}@example.com`,
      emailVerified: true, role: 'customer', locale: 'en',
    };
    expect(await joinWaitlistAction({ raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity: 0 }))
      .toEqual({ ok: false, error: { code: 'INVALID_SELECTION' } });

    await buyReservedSeats(db, {
      userId: fx.users[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], ref: 'act_b1',
    });
    const joined = await joinWaitlistAction({ raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity: 1 });
    expect(joined.ok).toBe(true);
    if (!joined.ok) return;

    // Works both with bound primitive ID and object payload.
    const boundLeave = leaveWaitlistAction.bind(null, joined.entryId);
    expect((await boundLeave()).ok).toBe(true);
  });

  it('serializes claimed waitlist orders with extensionsLeft=0, waitlistOfferMinutes duration, and checkout maxExtensions=0', async () => {
    await db.update(settings).set({ value: 25 }).where(eq(settings.key, 'waitlist_offer_minutes'));
    await db.update(settings).set({ value: 10 }).where(eq(settings.key, 'hold_extensions'));
    await buyReservedSeats(db, {
      userId: fx.users[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], ref: 'act_b2',
    });

    state.viewer = {
      id: fx.users[1]!, name: 'U2', email: `${fx.users[1]}@example.com`,
      emailVerified: true, role: 'customer', locale: 'en',
    };
    const joined = await joinWaitlistAction({ raceDayId: fx.raceDayId, standId: fx.finishStandId, quantity: 1 });
    if (!joined.ok) throw new Error('join failed');

    await db.execute(sql`DELETE FROM seat_claims WHERE race_day_id = ${fx.raceDayId} AND seat_id = ${fx.finishSeats[0]!}`);
    await advanceWaitlistForStand(db, fx.raceDayId, fx.finishStandId);

    const boundClaim = claimWaitlistOfferAction.bind(null, joined.entryId);
    const claimed = await boundClaim('en');
    expect(claimed.ok).toBe(true);
    if (!claimed.ok) return;
    expect(claimed.order.extensionsLeft).toBe(0);
    expect(claimed.order.holdDurationSeconds).toBe(25 * 60);

    const checkout = await loadCheckoutPageData(fx.users[1]!, claimed.order.code);
    expect(checkout?.maxExtensions).toBe(0);
    expect(checkout?.holdMinutes).toBe(25);
  });
});
