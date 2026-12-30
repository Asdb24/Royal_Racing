import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { createTestDb } from '@/db/testing';
import type { Viewer } from '@/modules/identity';
import { advanceWaitlistForStand } from '@/modules/waitlist';
import { buyReservedSeats, seedWaitlistWorld, type WaitlistTestWorld } from '@/modules/waitlist/waitlist-test-fixtures';
import { INITIAL_WAITLIST_FORM_STATE } from '@/ui/waitlist/types';

const state: { db: Db | null; viewer: Viewer | null } = { db: null, viewer: null };

vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));
vi.mock('@/db/client', async () => ({
  ...(await vi.importActual<typeof import('@/db/client')>('@/db/client')),
  db: () => state.db!,
}));
vi.mock('@/modules/identity', async () => ({
  ...(await vi.importActual<typeof import('@/modules/identity')>('@/modules/identity')),
  getViewer: async () => state.viewer,
}));

import {
  claimWaitlistStateAction,
  joinWaitlistStateAction,
  leaveWaitlistStateAction,
} from './waitlist-state-actions';

function makeForm(fields: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

let db: Db;
let fx: WaitlistTestWorld;

beforeEach(async () => {
  db = await createTestDb();
  state.db = db;
  state.viewer = null;
  fx = await seedWaitlistWorld(db, { finishCapacity: 1 });
});

describe('waitlist form-state validation and lifecycle', () => {
  it('preserves selected quantity and links validation error to waitlist-quantity field', async () => {
    state.viewer = {
      id: fx.users[1]!, name: 'U2', email: `${fx.users[1]}@example.com`,
      emailVerified: true, role: 'customer', locale: 'en',
    };
    const res = await joinWaitlistStateAction(
      INITIAL_WAITLIST_FORM_STATE,
      makeForm({ locale: 'en', slug: 'wl-day', raceDayId: String(fx.raceDayId), standId: String(fx.finishStandId), quantity: '99' }),
    );
    expect(res.status).toBe('error');
    expect(res.values?.quantity).toBe('99');
    expect(res.fieldErrors['waitlist-quantity']).toBeTruthy();
    expect(res.errors[0]?.fieldId).toBe('waitlist-quantity');
  });

  it('joins, reports position, leaves, and explains demo reset missing entry', async () => {
    await buyReservedSeats(db, {
      userId: fx.users[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], ref: 'wl_st_1',
    });
    state.viewer = {
      id: fx.users[1]!, name: 'U2', email: `${fx.users[1]}@example.com`,
      emailVerified: true, role: 'customer', locale: 'en',
    };
    const joined = await joinWaitlistStateAction(
      INITIAL_WAITLIST_FORM_STATE,
      makeForm({ locale: 'en', slug: 'wl-day', raceDayId: String(fx.raceDayId), standId: String(fx.finishStandId), quantity: '1' }),
    );
    expect(joined.status).toBe('success');
    expect(joined.joinedEntry?.position).toBe(1);

    const left = await leaveWaitlistStateAction(
      INITIAL_WAITLIST_FORM_STATE,
      makeForm({ locale: 'en', slug: 'wl-day', entryId: String(joined.joinedEntry!.entryId) }),
    );
    expect(left.status).toBe('success');
    expect(left.leftEntryId).toBe(joined.joinedEntry!.entryId);

    state.viewer = { ...state.viewer, isDemo: true };
    const missing = await claimWaitlistStateAction(
      INITIAL_WAITLIST_FORM_STATE,
      makeForm({ locale: 'en', slug: 'wl-day', entryId: '999999' }),
    );
    expect(missing.status).toBe('error');
    expect(missing.errors[0]?.message).toContain('nightly reset');
  });
});

describe('waitlist form-state claim action', () => {
  it('claims an offered entry and redirects to checkout', async () => {
    await buyReservedSeats(db, {
      userId: fx.users[0]!, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!], ref: 'wl_st_2',
    });
    state.viewer = {
      id: fx.users[1]!, name: 'U2', email: `${fx.users[1]}@example.com`,
      emailVerified: true, role: 'customer', locale: 'en',
    };
    const joined = await joinWaitlistStateAction(
      INITIAL_WAITLIST_FORM_STATE,
      makeForm({ locale: 'en', slug: 'wl-day', raceDayId: String(fx.raceDayId), standId: String(fx.finishStandId), quantity: '1' }),
    );
    if (!joined.joinedEntry) throw new Error('expected joinedEntry');

    await db.execute(sql`DELETE FROM seat_claims WHERE race_day_id = ${fx.raceDayId} AND seat_id = ${fx.finishSeats[0]!}`);
    await advanceWaitlistForStand(db, fx.raceDayId, fx.finishStandId);

    await expect(
      claimWaitlistStateAction(
        INITIAL_WAITLIST_FORM_STATE,
        makeForm({ locale: 'en', slug: 'wl-day', entryId: String(joined.joinedEntry.entryId) }),
      ),
    ).rejects.toThrow(/REDIRECT:\/checkout\/RR/);
  });
});
