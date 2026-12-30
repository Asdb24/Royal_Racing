import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { queryRows, type Db } from '@/db/client';
import { outbox } from '@/db/schema';
import { createPgTestDb, type PgTestDb } from '@/db/testing-pg';
import { race, resetBookingState } from '@/modules/booking/hold-test-fixtures';
import { enqueue, OUTBOX_MAX_ATTEMPTS, runOutbox } from './index';
import type { OutboxHandlers } from './types';

let pgDb: PgTestDb;
let db: Db;

function makeHandlers(overrides: Partial<OutboxHandlers> = {}): OutboxHandlers {
  const base: OutboxHandlers = {
    order_paid_mail: async () => {},
    late_refund_mail: async () => {},
    ticket_cancelled_mail: async () => {},
    transfer_invite_mail: async () => {},
    transfer_accepted_mail: async () => {},
    transfer_recalled_mail: async () => {},
    transfer_returned_mail: async () => {},
    transfer_cancelled_mail: async () => {},
    ballot_won_mail: async () => {},
    ballot_lost_mail: async () => {},
    ballot_expired_mail: async () => {},
    dispatch_race_alerts: async () => {},
    race_alert_mail: async () => {},
    advance_waitlist: async () => {},
    waitlist_offer_mail: async () => {},
    waitlist_skipped_mail: async () => {},
    waitlist_cancelled_mail: async () => {},
    resale_sold_mail: async () => {},
    send_refund: async () => {},
    expire_payment: async () => {},
  };
  return { ...base, ...overrides } as OutboxHandlers;
}

beforeAll(async () => {
  pgDb = await createPgTestDb();
  db = pgDb.db;
});

beforeEach(async () => {
  await db.execute(sql`TRUNCATE TABLE outbox RESTART IDENTITY CASCADE`);
  await resetBookingState(db);
});

afterAll(async () => {
  await pgDb.drop();
});

describe('outbox transactional delivery and concurrency', () => {
  it('giao dịch bị huỷ thì không có gì để gửi', async () => {
    await expect(
      db.transaction(async (tx) => {
        await enqueue(tx as unknown as Db, {
          kind: 'order_paid_mail',
          payload: { orderId: 1 },
          dedupeKey: 'mail:rollback:1',
        });
        throw new Error('rollback me');
      }),
    ).rejects.toThrow('rollback me');

    expect(await db.select().from(outbox)).toHaveLength(0);
  });

  it('10 tiến trình chạy cùng lúc, mỗi việc chạy đúng một lần', async () => {
    for (let i = 0; i < 15; i++) {
      await enqueue(db, {
        kind: 'order_paid_mail',
        payload: { id: i },
        dedupeKey: `mail:conc:${i}`,
      });
    }
    const counts = new Map<number, number>();
    const handlers = makeHandlers({
      order_paid_mail: async (payload) => {
        const id = Number(payload.id);
        counts.set(id, (counts.get(id) ?? 0) + 1);
      },
    });
    const results = await race(pgDb.pool, 10, (cdb) => runOutbox(cdb, handlers, { limit: 20 }));
    expect(results.reduce((sum, r) => sum + r.done, 0)).toBe(15);
    expect(counts.size).toBe(15);
    for (const c of counts.values()) expect(c).toBe(1);
  });
});

describe('outbox retries and lease recovery', () => {
  it('việc lỗi được thử lại sau 1, 5, 30 phút rồi 2 giờ, tối đa 8 lần', async () => {
    let base = new Date('2026-12-28T10:00:00.000Z');
    await enqueue(db, {
      kind: 'send_refund',
      payload: { refundId: 1 },
      dedupeKey: 'refund:retry:1',
      notBefore: base,
    });
    const handlers = makeHandlers({
      send_refund: async () => {
        throw new Error('gateway down sk_test_secret_value Bearer abcdef');
      },
    });
    const expectedDelays = [1, 5, 30, 120, 120, 120, 120, 120];
    for (let attempt = 1; attempt <= OUTBOX_MAX_ATTEMPTS; attempt++) {
      const res = await runOutbox(db, handlers, { now: base });
      expect(res.failed).toBe(1);
      const [row] = await db.select().from(outbox);
      expect(row?.attempts).toBe(attempt);
      expect(row?.lastError).not.toContain('sk_test_secret_value');
      expect(row?.lastError).not.toContain('abcdef');
      const expectedNext = base.getTime() + expectedDelays[attempt - 1]! * 60_000;
      expect(row!.nextAttemptAt.getTime()).toBe(expectedNext);
      base = new Date(expectedNext);
    }
    const finalRun = await runOutbox(db, handlers, { now: new Date(base.getTime() + 86_400_000) });
    expect(finalRun).toEqual({ claimed: 0, done: 0, failed: 0 });
  });
});

describe('outbox lease recovery and isolation', () => {
  it('tiến trình chết giữa chừng: sau 5 phút việc được làm lại', async () => {
    const start = new Date('2026-12-28T10:00:00.000Z');
    await enqueue(db, {
      kind: 'expire_payment',
      payload: { paymentId: 42 },
      dedupeKey: 'exp:lease:42',
      notBefore: start,
    });
    await db.execute(sql`
      UPDATE outbox SET locked_until = ${new Date(start.getTime() + 5 * 60_000).toISOString()}::timestamptz
    `);
    let runs = 0;
    const handlers = makeHandlers({
      expire_payment: async () => {
        runs++;
      },
    });
    const tooEarly = await runOutbox(db, handlers, { now: new Date(start.getTime() + 4 * 60_000) });
    expect(tooEarly.claimed).toBe(0);
    expect(runs).toBe(0);

    const recovered = await runOutbox(db, handlers, { now: new Date(start.getTime() + 5 * 60_000) });
    expect(recovered.done).toBe(1);
    expect(runs).toBe(1);
    const rows = await queryRows<{ done_at: Date | null }>(db, sql`SELECT done_at FROM outbox`);
    expect(rows[0]?.done_at).not.toBeNull();
  });

  it('một việc lỗi không chặn việc khác', async () => {
    await enqueue(db, { kind: 'order_paid_mail', payload: { id: 'bad' }, dedupeKey: 'mail:bad' });
    await enqueue(db, { kind: 'order_paid_mail', payload: { id: 'good' }, dedupeKey: 'mail:good' });
    const doneIds: string[] = [];
    const handlers = makeHandlers({
      order_paid_mail: async (payload) => {
        if (payload.id === 'bad') throw new Error('smtp failure');
        doneIds.push(String(payload.id));
      },
    });
    const res = await runOutbox(db, handlers);
    expect(res).toEqual({ claimed: 2, done: 1, failed: 1 });
    expect(doneIds).toEqual(['good']);
  });
});
