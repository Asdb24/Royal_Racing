import type { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { createTestDbWithClient } from '@/db/testing';
import { createLottery, drawLottery, holdBallotSeats, submitBallotEntry } from '@/modules/ballot';
import {
  dbNow,
  seedBallotWorld,
  shiftLotteryPastClose,
  TEST_BALLOT_SECRET,
} from '@/modules/ballot/ballot-test-fixtures';
import { extendHold } from './index';

/** The canonical lock order of the whole project, as far as holds need it. */
const STEP: Readonly<Record<string, number>> = {
  race_days: 1, packages: 2, lotteries: 3, race_day_stands: 4, users: 5, orders: 6, payments: 7,
  race_day_add_ons: 8, seats: 9, seat_claims: 10, tickets: 11, ticket_transfers: 12,
  resale_listings: 13, waitlist_entries: 14, lottery_entries: 15, invoice_counters: 16,
};

interface LockEvent {
  table: string;
  kind: 'select' | 'dml';
  sql: string;
}

function recordLock(events: LockEvent[], text: string): void {
  const selectTable = /\bFROM\s+"?(\w+)/i.exec(text)?.[1];
  if (selectTable && /\bFOR\s+(NO KEY UPDATE|UPDATE|SHARE)\b/i.test(text)) {
    events.push({ table: selectTable, kind: 'select', sql: text });
    return;
  }
  const dmlTable = /(?:^\s*|\(\s*)(?:UPDATE|DELETE\s+FROM)\s+"?(\w+)/im.exec(text)?.[1];
  if (dmlTable && Object.hasOwn(STEP, dmlTable)) {
    events.push({ table: dmlTable, kind: 'dml', sql: text });
  }
}

function traceLocks(pglite: PGlite): LockEvent[] {
  const events: LockEvent[] = [];
  const begin = pglite.transaction.bind(pglite);
  pglite.transaction = (async (work: Parameters<PGlite['transaction']>[0]) =>
    begin((tx) => {
      const query = tx.query.bind(tx);
      tx.query = ((...args: Parameters<typeof query>) => {
        recordLock(events, String(args[0]));
        return query(...args);
      }) as typeof query;
      const exec = tx.exec.bind(tx);
      tx.exec = ((...args: Parameters<typeof exec>) => {
        recordLock(events, String(args[0]));
        return exec(...args);
      }) as typeof exec;
      return work(tx);
    })) as PGlite['transaction'];
  return events;
}

async function winTwoSeats(db: Db) {
  const fx = await seedBallotWorld(db);
  const now = await dbNow(db);
  const created = await createLottery(db, fx.admin, {
    raceDayId: fx.raceDayId,
    registrationOpensAt: new Date(now.getTime() - 60_000),
    registrationClosesAt: new Date(now.getTime() + 3_600_000),
  }, { masterSecret: TEST_BALLOT_SECRET });
  if (!created.ok) throw new Error('create failed');
  const { lotteryId } = created.value;
  const entry = await submitBallotEntry(db, {
    userId: fx.users[0]!, lotteryId, standId: fx.finishStandId, quantity: 2,
  });
  if (!entry.ok) throw new Error('entry failed');
  await shiftLotteryPastClose(db, lotteryId);
  const drawn = await drawLottery(db, fx.admin, lotteryId, { masterSecrets: [TEST_BALLOT_SECRET] });
  if (!drawn.ok) throw new Error('draw failed');
  return { fx, entryId: entry.value.entryId };
}

function expectCanonical(events: LockEvent[], mustLock: string[]) {
  const selectedTables = new Set<string>();
  const acquiredSteps: number[] = [];
  for (const event of events) {
    if (event.kind === 'select') {
      acquiredSteps.push(STEP[event.table] ?? Number.NaN);
      selectedTables.add(event.table);
    } else if (!selectedTables.has(event.table)) {
      acquiredSteps.push(STEP[event.table] ?? Number.NaN);
    }
  }
  const summary = events.map((e) => `${e.kind}:${e.table}`).join(' -> ');
  expect(acquiredSteps, summary).toEqual(acquiredSteps.toSorted((a, b) => a - b));
  expect([...selectedTables], summary).toEqual(expect.arrayContaining(mustLock));
  expect(events.some((e) => e.kind === 'dml' && e.table === 'seat_claims'), summary).toBe(true);
  expect(events.some((e) => e.kind === 'dml' && e.table === 'orders'), summary).toBe(true);
  for (const event of events) {
    if (event.kind === 'select' && event.table === 'seat_claims') {
      expect(event.sql).toMatch(/ORDER\s+BY\s+race_day_id(?:\s+ASC)?\s*,\s*seat_id/i);
    }
    if (event.kind === 'select' && event.table === 'seats') {
      expect(event.sql).toMatch(/ORDER\s+BY\s+(?:s\.)?id/i);
    }
  }
}

describe('ballot holds follow the canonical lock order', () => {
  it('locks held claims after seats and before the ballot entry, on a change of seats and on an extension', async () => {
    const { db, client } = await createTestDbWithClient();
    const { fx, entryId } = await winTwoSeats(db);
    const userId = fx.users[0]!;
    const hold = (seatIds: number[]) => holdBallotSeats(db, { userId, entryId, seatIds, locale: 'en' });
    expect((await hold([fx.finishSeats[0]!])).ok).toBe(true);

    const locked = traceLocks(client);
    const changed = await hold([fx.finishSeats[1]!, fx.finishSeats[2]!]);
    if (!changed.ok) throw new Error(changed.error.code);
    expectCanonical(locked, ['race_days', 'users', 'orders', 'seats', 'seat_claims', 'lottery_entries']);

    locked.length = 0;
    expect((await extendHold(db, { userId, orderId: changed.value.orderId })).ok).toBe(true);
    expectCanonical(locked, ['race_days', 'lotteries', 'users', 'orders', 'seats', 'seat_claims', 'lottery_entries']);
  });
});
