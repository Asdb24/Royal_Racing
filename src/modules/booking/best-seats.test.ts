import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { createTestDb } from '@/db/testing';
import { seedClaimOrder, seedTokyoStandDay } from './availability-test-fixtures';
import { findBestSeats, pickBestSeatCluster } from './best-seats';
import type { StandCode, StandSeat } from './types';

let db: Db;
let raceDayId = 0;
let seatMeta = new Map<number, string>();
let standData = new Map<StandCode, { seatIds: number[]; byLabel: Map<string, number> }>();

async function seedVenueDay() {
  const day = await seedTokyoStandDay(db, [
    { code: 'bend', kind: 'reserved', capacity: 180, price: 4000 },
    { code: 'main', kind: 'reserved', capacity: 180, price: 12000 },
    { code: 'finish', kind: 'reserved', capacity: 180, price: 30000 },
    { code: 'standing', kind: 'general', capacity: 200, price: 2000 },
  ]);
  raceDayId = day.raceDayId;
  seatMeta = new Map();
  standData = day.stands;
  for (const [code, info] of day.stands) {
    for (const [label, id] of info.byLabel) {
      seatMeta.set(id, `${code} ${label}`);
    }
  }
}

async function blockAllExcept(standCode: StandCode, keepLabels: readonly string[]) {
  const keepSet = new Set(keepLabels);
  const info = standData.get(standCode)!;
  const toBlock: number[] = [];
  for (const [label, id] of info.byLabel) {
    if (!keepSet.has(label)) toBlock.push(id);
  }
  await seedClaimOrder(db, {
    userId: 'blocker',
    raceDayId,
    code: 'RRABCDEFGH',
    status: 'paid',
    seatIds: toBlock,
    state: 'sold',
    expiresAt: null,
  });
}

function labelsOf(ids: number[] | null): string[] | null {
  return ids ? ids.map((id) => seatMeta.get(id) ?? `unknown:${id}`) : null;
}

beforeEach(async () => {
  db = await createTestDb();
  await seedVenueDay();
});

describe('findBestSeats selection priority', () => {
  it('picks finish E8 and E9 by default for 2 guests', async () => {
    expect(labelsOf(await findBestSeats(db, { raceDayId, count: 2 }))).toEqual([
      'finish E8',
      'finish E9',
    ]);
  });

  it('respects maxPriceMinor budget and returns null if none fit', async () => {
    const within = labelsOf(await findBestSeats(db, { raceDayId, count: 2, maxPriceMinor: 12000 }));
    expect(within?.[0]).toMatch(/^main /);
    expect(await findBestSeats(db, { raceDayId, count: 2, maxPriceMinor: 100 })).toBeNull();
  });

  it('supports wheelchair requests and never assigns wheelchair/companion by default', async () => {
    expect(labelsOf(await findBestSeats(db, { raceDayId, count: 2, wheelchair: true }))).toEqual([
      'finish A1',
      'finish A2',
    ]);
    await blockAllExcept('finish', ['A1', 'A2']);
    expect(await findBestSeats(db, { raceDayId, count: 2, standCode: 'finish' })).toBeNull();
  });
});

describe('findBestSeats contiguity and orphan avoidance', () => {
  it('returns null when free seats are non-contiguous or split across aisle', async () => {
    await blockAllExcept('finish', ['E1', 'E3']);
    expect(await findBestSeats(db, { raceDayId, count: 2, standCode: 'finish' })).toBeNull();

    db = await createTestDb();
    await seedVenueDay();
    await blockAllExcept('finish', ['E9', 'E10']);
    expect(await findBestSeats(db, { raceDayId, count: 2, standCode: 'finish' })).toBeNull();
  });

  it('avoids leaving a single orphan seat when another cluster leaves zero orphans', () => {
    const freeSeats: StandSeat[] = [
      { id: 1, row: 'E', number: 7, block: 1, type: 'standard', state: 'free' },
      { id: 2, row: 'E', number: 8, block: 1, type: 'standard', state: 'free' },
      { id: 3, row: 'E', number: 9, block: 1, type: 'standard', state: 'free' },
      { id: 4, row: 'E', number: 10, block: 2, type: 'standard', state: 'free' },
      { id: 5, row: 'E', number: 11, block: 2, type: 'standard', state: 'free' },
      { id: 6, row: 'E', number: 12, block: 2, type: 'standard', state: 'free' },
      { id: 7, row: 'E', number: 13, block: 2, type: 'standard', state: 'free' },
    ];
    expect(pickBestSeatCluster(freeSeats, { count: 2 })).toEqual([4, 5]);
  });

  it('does not count wheelchair/companion seats as orphans for standard bookings', () => {
    const rowA: StandSeat[] = [
      { id: 6, row: 'A', number: 6, block: 1, type: 'companion', state: 'free' },
      { id: 7, row: 'A', number: 7, block: 1, type: 'standard', state: 'free' },
      { id: 8, row: 'A', number: 8, block: 1, type: 'standard', state: 'free' },
      { id: 9, row: 'A', number: 9, block: 1, type: 'standard', state: 'free' },
      { id: 10, row: 'A', number: 10, block: 2, type: 'standard', state: 'free' },
      { id: 11, row: 'A', number: 11, block: 2, type: 'standard', state: 'free' },
      { id: 12, row: 'A', number: 12, block: 2, type: 'standard', state: 'free' },
      { id: 13, row: 'A', number: 13, block: 2, type: 'standard', state: 'free' },
    ];
    // Block 1 has only 3 standard seats (1 orphan); block 2 [10,11] leaves 0 orphans.
    // If companion A6 were mistakenly counted, block 1 [8,9] would win with 0 orphans.
    expect(pickBestSeatCluster(rowA, { count: 2 })).toEqual([10, 11]);
  });

  it('prefers rows E/F over A/J, closer to aisle, and returns null when wheelchair requested with none free', () => {
    const seats: StandSeat[] = [
      { id: 1, row: 'A', number: 8, block: 1, type: 'standard', state: 'free' },
      { id: 2, row: 'A', number: 9, block: 1, type: 'standard', state: 'free' },
      { id: 3, row: 'F', number: 6, block: 1, type: 'standard', state: 'free' },
      { id: 4, row: 'F', number: 7, block: 1, type: 'standard', state: 'free' },
      { id: 5, row: 'F', number: 8, block: 1, type: 'standard', state: 'free' },
      { id: 6, row: 'F', number: 9, block: 1, type: 'standard', state: 'free' },
    ];
    expect(pickBestSeatCluster(seats, { count: 2 })).toEqual([5, 6]);
    expect(pickBestSeatCluster(seats, { count: 2, wheelchair: true })).toBeNull();
  });

  it('returns null for invalid count', async () => {
    expect(await findBestSeats(db, { raceDayId, count: 0 })).toBeNull();
  });
});
