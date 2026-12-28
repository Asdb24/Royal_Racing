import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Db } from './client';
import { checkDatabase } from './health';

let client: PGlite;

beforeAll(async () => {
  client = new PGlite();
  await client.waitReady;
}, 60_000);

afterAll(() => client.close());

it('trả true khi database trả lời', async () => {
  expect(await checkDatabase(drizzle(client) as unknown as Db)).toBe(true);
});

it('trả false thay vì treo', async () => {
  const stuck = { execute: () => new Promise(() => {}) } as unknown as Db;
  const t = Date.now();
  expect(await checkDatabase(stuck, 200)).toBe(false);
  expect(Date.now() - t).toBeLessThan(1000);
});

it('trả false khi database báo lỗi', async () => {
  const failing = {
    execute: () => Promise.reject(new Error('connection refused')),
  } as unknown as Db;
  expect(await checkDatabase(failing)).toBe(false);
});
