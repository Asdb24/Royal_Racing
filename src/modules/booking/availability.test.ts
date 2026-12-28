import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { createTestDb } from '@/db/testing';
import { getAvailability, getStandSeats } from './availability';
import { seedClaimOrder, seedTokyoStandDay } from './availability-test-fixtures';

let testDb: Db;

async function seedAvailability() {
  const day = await seedTokyoStandDay(testDb, [
    { code: 'finish', kind: 'reserved', capacity: 180, price: 30000 },
  ]);
  const byLabel = day.stands.get('finish')!.byLabel;
  const future = new Date(Date.now() + 600_000);
  const past = new Date(Date.now() - 60_000);

  await seedClaimOrder(testDb, {
    userId: 'viewer-1',
    raceDayId: day.raceDayId,
    code: 'RRABCDEFGH',
    status: 'pending',
    seatIds: [byLabel.get('A1')!],
    state: 'held',
    expiresAt: future,
  });
  await seedClaimOrder(testDb, {
    userId: 'other-1',
    raceDayId: day.raceDayId,
    code: 'RRJKLMNPQR',
    status: 'pending',
    seatIds: [byLabel.get('A3')!],
    state: 'held',
    expiresAt: future,
    totalMinor: 60000,
  });
  await seedClaimOrder(testDb, {
    userId: 'expired-1',
    raceDayId: day.raceDayId,
    code: 'RRSTUVWXYZ',
    status: 'expired',
    seatIds: [byLabel.get('A4')!],
    state: 'held',
    expiresAt: past,
  });
  await seedClaimOrder(testDb, {
    userId: 'buyer-1',
    raceDayId: day.raceDayId,
    code: 'RR23456789',
    status: 'paid',
    seatIds: [byLabel.get('A5')!],
    state: 'sold',
    expiresAt: null,
  });

  return {
    raceDayId: day.raceDayId,
    seatA1: byLabel.get('A1')!,
    seatA3: byLabel.get('A3')!,
    seatA4: byLabel.get('A4')!,
    seatA5: byLabel.get('A5')!,
    viewerId: 'viewer-1',
    otherId: 'other-1',
  };
}

beforeEach(async () => {
  testDb = await createTestDb();
});

describe('getStandSeats and getAvailability', () => {
  it('marks mine, held, sold, and treats expired holds as free', async () => {
    const fx = await seedAvailability();
    const viewerSeats = await getStandSeats(testDb, {
      raceDayId: fx.raceDayId,
      standCode: 'finish',
      viewerId: fx.viewerId,
    });
    const byId = (id: number) => viewerSeats.find((s) => s.id === id);

    expect(byId(fx.seatA1)?.state).toBe('mine');
    expect(byId(fx.seatA3)?.state).toBe('held');
    expect(byId(fx.seatA4)?.state).toBe('free');
    expect(byId(fx.seatA5)?.state).toBe('sold');

    const otherView = await getStandSeats(testDb, {
      raceDayId: fx.raceDayId,
      standCode: 'finish',
      viewerId: fx.otherId,
    });
    expect(otherView.find((s) => s.id === fx.seatA1)?.state).toBe('held');
    expect(otherView.find((s) => s.id === fx.seatA3)?.state).toBe('mine');

    const summary = await getAvailability(testDb, fx.raceDayId);
    expect(summary).toEqual([
      {
        standCode: 'finish',
        free: 177,
        wheelchairFree: 1,
        priceMinor: 30000,
        currency: 'JPY',
      },
    ]);
  });
});
