import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { orders, raceDays, seats, stands, users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { importAll } from '@/importer/plan';
import { holdSeatsAction } from './actions';

let testDb: Db;
let viewerUser: { id: string; name: string; email: string; emailVerified: boolean; role: 'customer'; locale: 'en' };

vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
}));

vi.mock('@/db/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/db/client')>();
  return { ...actual, db: () => testDb };
});

vi.mock('@/modules/identity', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/modules/identity')>();
  return { ...actual, getViewer: async () => viewerUser };
});

const DATA_DIR = path.resolve(import.meta.dirname, '../../../../../data');

async function loadChurchillAndTokyoFixtures() {
  const [churchill] = await testDb
    .select({ id: raceDays.id, venueId: raceDays.venueId })
    .from(raceDays)
    .where(eq(raceDays.slug, 'churchill-downs-2027-05-01'));
  const [tokyo] = await testDb
    .select({ id: raceDays.id, venueId: raceDays.venueId })
    .from(raceDays)
    .where(eq(raceDays.slug, 'tokyo-2027-05-30'));
  expect(churchill && tokyo).toBeTruthy();

  const [churchillStand] = await testDb
    .select({ id: stands.id })
    .from(stands)
    .where(eq(stands.venueId, churchill!.venueId));
  const [tokyoStand] = await testDb
    .select({ id: stands.id })
    .from(stands)
    .where(eq(stands.venueId, tokyo!.venueId));
  const churchillSeats = await testDb
    .select({ id: seats.id })
    .from(seats)
    .where(eq(seats.standId, churchillStand!.id));
  const [tokyoSeat] = await testDb
    .select({ id: seats.id })
    .from(seats)
    .where(eq(seats.standId, tokyoStand!.id));
  return { churchill: churchill!, churchillSeats, tokyoSeat: tokyoSeat! };
}

describe('holdSeatsAction Zod and DB boundary validation', () => {
  beforeAll(async () => {
    testDb = await createTestDb();
    await importAll(testDb, DATA_DIR, { write: true });
    viewerUser = {
      id: 'usr-action-test-1',
      name: 'Action Tester',
      email: 'action-test@royal-test.example',
      emailVerified: true,
      role: 'customer',
      locale: 'en',
    };
    await testDb.insert(users).values({
      id: viewerUser.id,
      name: viewerUser.name,
      email: viewerUser.email,
      emailVerified: true,
      role: 'customer',
      locale: 'en',
    });
  }, 30_000);

  it('rejects non-numeric raceDayId, negative ID, overflow ID, 7 seats, and foreign-day seats with 0 orders written', async () => {
    const { churchill, churchillSeats, tokyoSeat } = await loadChurchillAndTokyoFixtures();

    expect(await holdSeatsAction({ raceDayId: 'not-a-number', seatIds: [churchillSeats[0]!.id], locale: 'en' }))
      .toEqual({ ok: false, error: { code: 'INVALID_SELECTION' } });
    expect(await holdSeatsAction({ raceDayId: -1, seatIds: [churchillSeats[0]!.id], locale: 'en' }))
      .toEqual({ ok: false, error: { code: 'INVALID_SELECTION' } });
    expect(await holdSeatsAction({ raceDayId: 2_147_483_648, seatIds: [churchillSeats[0]!.id], locale: 'en' }))
      .toEqual({ ok: false, error: { code: 'INVALID_SELECTION' } });
    expect(await holdSeatsAction({ raceDayId: churchill.id, seatIds: churchillSeats.slice(0, 7).map((s) => s.id), locale: 'en' }))
      .toEqual({ ok: false, error: { code: 'INVALID_SELECTION' } });
    expect(await holdSeatsAction({ raceDayId: churchill.id, seatIds: [tokyoSeat.id], locale: 'en' }))
      .toEqual({ ok: false, error: { code: 'INVALID_SELECTION' } });

    const written = await testDb.select({ id: orders.id }).from(orders);
    expect(written).toHaveLength(0);
  });
});
