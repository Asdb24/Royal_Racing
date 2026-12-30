import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { outbox } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { OUTBOX_MAX_ATTEMPTS } from '@/modules/outbox';
import { handleReadyRequest } from './ready-response';

describe('GET /api/ready ok and degraded states', () => {
  it('returns 200 ok on a migrated database with zero dead outbox jobs', async () => {
    const db = await createTestDb();
    const res = await handleReadyRequest(new Request('http://localhost/api/ready'), { db });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ status: 'ok', database: 'ok', migrations: 'ok', deadJobs: 0 });
  });

  it('returns 200 degraded with deadJobs count when dead outbox jobs exist', async () => {
    const db = await createTestDb();
    await db.insert(outbox).values([
      { kind: 'order_paid_mail', payload: { orderId: 1 }, dedupeKey: 'dead-1', attempts: OUTBOX_MAX_ATTEMPTS },
      { kind: 'send_refund', payload: { refundId: 2 }, dedupeKey: 'dead-2', attempts: OUTBOX_MAX_ATTEMPTS + 1 },
      { kind: 'order_paid_mail', payload: { orderId: 3 }, dedupeKey: 'done-1', attempts: OUTBOX_MAX_ATTEMPTS, doneAt: new Date() },
      { kind: 'order_paid_mail', payload: { orderId: 4 }, dedupeKey: 'retry-1', attempts: OUTBOX_MAX_ATTEMPTS - 1 },
    ]);
    const res = await handleReadyRequest(new Request('http://localhost/api/ready'), { db });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'degraded', database: 'ok', migrations: 'ok', deadJobs: 2 });
  });
});

describe('GET /api/ready failure states', () => {
  it('returns 503 pending when applied migrations are behind journal count', async () => {
    const db = await createTestDb();
    const res = await handleReadyRequest(new Request('http://localhost/api/ready'), { db, expectedMigrations: 999 });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: 'not_ready', database: 'ok', migrations: 'pending', deadJobs: 0 });
  });

  it('returns 503 without leaking internal details when database fails', async () => {
    const failing = {
      execute: () => Promise.reject(new Error('postgres://royal:secret@db:5432/royal relation secret_table failed')),
    } as unknown as Db;
    const res = await handleReadyRequest(new Request('http://localhost/api/ready'), { db: failing });
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body).toEqual({ status: 'not_ready', database: 'fail', migrations: 'unknown', deadJobs: null });
    expect(JSON.stringify(body)).not.toMatch(/secret|postgres:\/\/|secret_table/);
  });

  it('returns 503 not_ready when database hangs beyond timeout', async () => {
    const stuck = { execute: () => new Promise(() => {}) } as unknown as Db;
    const started = Date.now();
    const res = await handleReadyRequest(new Request('http://localhost/api/ready'), { db: stuck, timeoutMs: 150 });
    expect(res.status).toBe(503);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(await res.json()).toEqual({ status: 'not_ready', database: 'fail', migrations: 'unknown', deadJobs: null });
  });

  it('handles missing migration table gracefully without leaking SQL', async () => {
    const db = await createTestDb();
    await db.execute(sql`DROP TABLE IF EXISTS drizzle.__drizzle_migrations`);
    const res = await handleReadyRequest(new Request('http://localhost/api/ready'), { db });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: 'not_ready', database: 'ok', migrations: 'pending', deadJobs: 0 });
  });

  it('returns 503 JSON instead of throwing when migration journal is missing (OP-5)', async () => {
    const db = await createTestDb();
    const res = await handleReadyRequest(new Request('http://localhost/api/ready'), {
      db,
      journalPath: 'C:/nonexistent-rr-path/drizzle/meta/_journal.json',
    });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: 'not_ready', database: 'fail', migrations: 'unknown', deadJobs: null });
  });
});
