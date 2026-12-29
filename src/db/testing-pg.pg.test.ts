import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import { queryRows } from './client';
import { imports, settings } from './schema';
import { assertSafeTestDbName, createPgTestDb, type PgTestDb } from './testing-pg';

const created: PgTestDb[] = [];

async function makeDb(): Promise<PgTestDb> {
  const handle = await createPgTestDb();
  created.push(handle);
  return handle;
}

async function dbName(handle: PgTestDb): Promise<string> {
  const rows = await queryRows<{ name: string }>(handle.db, sql`SELECT current_database() AS name`);
  return rows[0]!.name;
}

async function listDatabases(): Promise<string[]> {
  const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await client.connect();
  try {
    const res = await client.query<{ datname: string }>(
      'SELECT datname FROM pg_database WHERE datistemplate = false',
    );
    return res.rows.map((r) => r.datname);
  } finally {
    await client.end();
  }
}

afterEach(async () => {
  while (created.length > 0) {
    const handle = created.pop()!;
    await handle.drop();
  }
});

describe('createPgTestDb isolation', () => {
  it('hai database test không thấy dữ liệu của nhau', async () => {
    const a = await makeDb();
    const b = await makeDb();

    await a.db.insert(settings).values({ key: 'x', value: 1 });
    expect(await b.db.select().from(settings)).not.toContainEqual(
      expect.objectContaining({ key: 'x' }),
    );

    await a.db.insert(imports).values({
      file: 'isolated-marker.csv',
      added: 1,
      changed: 0,
      missing: 0,
      ok: true,
    });

    const rowsInA = await a.db.select().from(imports);
    const rowsInB = await b.db.select().from(imports);
    expect(rowsInA).toContainEqual(expect.objectContaining({ file: 'isolated-marker.csv' }));
    expect(rowsInB).not.toContainEqual(expect.objectContaining({ file: 'isolated-marker.csv' }));
  });

  it('drop xoá đúng database của mình', async () => {
    const a = await makeDb();
    const b = await makeDb();
    const nameA = await dbName(a);
    const nameB = await dbName(b);

    expect(nameA).toMatch(/^rr_test_[a-z0-9]+$/);
    expect(nameB).toMatch(/^rr_test_[a-z0-9]+$/);
    expect(nameA).not.toBe(nameB);

    await a.drop();
    const remaining = await listDatabases();
    expect(remaining).not.toContain(nameA);
    expect(remaining).toContain(nameB);

    // Calling drop again is a safe no-op.
    await a.drop();
  });
});

describe('createPgTestDb safety checks', () => {
  it('báo lỗi rõ khi thiếu hoặc sai TEST_DATABASE_URL', async () => {
    const prev = process.env.TEST_DATABASE_URL;
    try {
      delete process.env.TEST_DATABASE_URL;
      await expect(createPgTestDb()).rejects.toThrow(/TEST_DATABASE_URL/);

      process.env.TEST_DATABASE_URL = 'http://127.0.0.1:5434/postgres';
      await expect(createPgTestDb()).rejects.toThrow(/TEST_DATABASE_URL/);

      process.env.TEST_DATABASE_URL = 'not-a-url';
      await expect(createPgTestDb()).rejects.toThrow(/TEST_DATABASE_URL/);
    } finally {
      if (prev === undefined) {
        delete process.env.TEST_DATABASE_URL;
      } else {
        process.env.TEST_DATABASE_URL = prev;
      }
    }
  });

  it('từ chối xoá tên database không bắt đầu bằng rr_test_', () => {
    expect(() => assertSafeTestDbName('rr_test')).toThrow(/rr_test_/);
    expect(() => assertSafeTestDbName('rr_real')).toThrow(/rr_test_/);
    expect(() => assertSafeTestDbName('postgres')).toThrow(/rr_test_/);
    expect(() => assertSafeTestDbName('rr_test_bad;DROP')).toThrow(/rr_test_/);
    expect(() => assertSafeTestDbName('rr_test_abc123def456')).not.toThrow();
  });
});
