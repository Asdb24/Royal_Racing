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
  it('picks finish E9 and E10 by default for 2 guests', async () => {
    expect(labelsOf(await findBestSeats(db, { raceDayId, count: 2 }))).toEqual([
      'finish E9',
      'finish E10',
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

describe('findBestSeats contiguity, aisles, and orphan avoidance', () => {
  it('returns null when free seats are non-contiguous', async () => {
    await blockAllExcept('finish', ['E1', 'E3']);
    expect(await findBestSeats(db, { raceDayId, count: 2, standCode: 'finish' })).toBeNull();
  });

  it('crosses one aisle only when no single block fits or group exceeds 5', async () => {
    await blockAllExcept('finish', ['E10', 'E11']);
    expect(labelsOf(await findBestSeats(db, { raceDayId, count: 2, standCode: 'finish' }))).toEqual([
      'finish E10',
      'finish E11',
    ]);

    db = await createTestDb();
    await seedVenueDay();
    await blockAllExcept('finish', ['E10', 'E11', 'D6', 'D7']);
    expect(labelsOf(await findBestSeats(db, { raceDayId, count: 2, standCode: 'finish' }))).toEqual([
      'finish D6',
      'finish D7',
    ]);

    db = await createTestDb();
    await seedVenueDay();
    expect(labelsOf(await findBestSeats(db, { raceDayId, count: 6, standCode: 'finish' }))).toEqual([
      'finish E8',
      'finish E9',
      'finish E10',
      'finish E11',
      'finish E12',
      'finish E13',
    ]);
  });

  it('avoids crossing two aisles', () => {
    const spansThreeBlocks: StandSeat[] = [
      { id: 1, row: 'E', number: 5, block: 1, type: 'standard', state: 'free' },
      { id: 2, row: 'E', number: 6, block: 2, type: 'standard', state: 'free' },
      { id: 3, row: 'E', number: 7, block: 2, type: 'standard', state: 'free' },
      { id: 4, row: 'E', number: 8, block: 2, type: 'standard', state: 'free' },
      { id: 5, row: 'E', number: 9, block: 2, type: 'standard', state: 'free' },
      { id: 6, row: 'E', number: 10, block: 2, type: 'standard', state: 'free' },
      { id: 7, row: 'E', number: 11, block: 3, type: 'standard', state: 'free' },
    ];
    expect(pickBestSeatCluster(spansThreeBlocks, { count: 7 })).toBeNull();
  });
});

describe('findBestSeats orphan avoidance and row preference', () => {
  it('avoids leaving a single orphan seat inside a block when another cluster leaves zero orphans', () => {
    const freeSeats: StandSeat[] = [
      { id: 1, row: 'E', number: 6, block: 2, type: 'standard', state: 'free' },
      { id: 2, row: 'E', number: 7, block: 2, type: 'standard', state: 'free' },
      { id: 3, row: 'E', number: 8, block: 2, type: 'standard', state: 'free' },
      { id: 4, row: 'E', number: 11, block: 3, type: 'standard', state: 'free' },
      { id: 5, row: 'E', number: 12, block: 3, type: 'standard', state: 'free' },
      { id: 6, row: 'E', number: 13, block: 3, type: 'standard', state: 'free' },
      { id: 7, row: 'E', number: 14, block: 3, type: 'standard', state: 'free' },
    ];
    expect(pickBestSeatCluster(freeSeats, { count: 2 })).toEqual([4, 5]);
  });

  it('does not count wheelchair/companion seats as orphans for standard bookings', () => {
    const rowA: StandSeat[] = [
      { id: 2, row: 'A', number: 2, block: 1, type: 'companion', state: 'free' },
      { id: 3, row: 'A', number: 3, block: 1, type: 'standard', state: 'free' },
      { id: 4, row: 'A', number: 4, block: 1, type: 'standard', state: 'free' },
      { id: 5, row: 'A', number: 5, block: 1, type: 'standard', state: 'free' },
      { id: 6, row: 'A', number: 16, block: 4, type: 'standard', state: 'free' },
      { id: 7, row: 'A', number: 17, block: 4, type: 'standard', state: 'free' },
      { id: 8, row: 'A', number: 18, block: 4, type: 'standard', state: 'free' },
      { id: 9, row: 'A', number: 19, block: 4, type: 'standard', state: 'free' },
    ];
    // [A4, A5] and [A16, A17] tie on centerDist2 (12); if A2 were counted as standard, [A4, A5] would win on startNumber with 0 orphans.
    expect(pickBestSeatCluster(rowA, { count: 2 })).toEqual([6, 7]);
  });

  it('prefers row E over A/I, closer to center, and returns null when wheelchair requested with none free', () => {
    const seats: StandSeat[] = [
      { id: 1, row: 'A', number: 9, block: 2, type: 'standard', state: 'free' },
      { id: 2, row: 'A', number: 10, block: 2, type: 'standard', state: 'free' },
      { id: 3, row: 'E', number: 6, block: 2, type: 'standard', state: 'free' },
      { id: 4, row: 'E', number: 7, block: 2, type: 'standard', state: 'free' },
      { id: 5, row: 'E', number: 8, block: 2, type: 'standard', state: 'free' },
      { id: 6, row: 'E', number: 9, block: 2, type: 'standard', state: 'free' },
    ];
    expect(pickBestSeatCluster(seats, { count: 2 })).toEqual([5, 6]);
    expect(pickBestSeatCluster(seats, { count: 2, wheelchair: true })).toBeNull();
  });

  it('returns null for invalid count', async () => {
    expect(await findBestSeats(db, { raceDayId, count: 0 })).toBeNull();
  });
});
