import crypto from 'node:crypto';
import path from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import type { Db } from './client';
import * as schema from './schema';

const migrationsFolder = path.resolve(import.meta.dirname, '../../drizzle');
const safeDbNamePattern = /^rr_test_[a-z0-9_]+$/;
const postgresProtocols = new Set(['postgres:', 'postgresql:']);

export interface PgTestDb {
  db: Db;
  pool: pg.Pool;
  databaseUrl: string;
  databaseName: string;
  drop(): Promise<void>;
}

function readAdminDatabaseUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  const usage =
    'TEST_DATABASE_URL is required for PostgreSQL tests ' +
    '(e.g. TEST_DATABASE_URL=postgres://royal:royal@127.0.0.1:5434/postgres npm run test:pg)';
  if (!raw) {
    throw new Error(usage);
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid TEST_DATABASE_URL "${raw}". ${usage}`);
  }
  if (!postgresProtocols.has(parsed.protocol) || parsed.hostname.length === 0) {
    throw new Error(`Invalid TEST_DATABASE_URL "${raw}". ${usage}`);
  }
  return raw;
}

export function assertSafeTestDbName(name: string): void {
  if (!name.startsWith('rr_test_') || !safeDbNamePattern.test(name)) {
    throw new Error(`Refusing to operate on unsafe database name "${name}"; expected /^rr_test_[a-z0-9_]+$/`);
  }
}

async function withAdminClient<T>(
  adminUrl: string,
  fn: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({
    connectionString: adminUrl,
    connectionTimeoutMillis: 10_000,
  });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function dropDatabaseByName(adminUrl: string, databaseName: string): Promise<void> {
  assertSafeTestDbName(databaseName);
  await withAdminClient(adminUrl, async (client) => {
    await client.query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`);
  });
}

function buildTestDatabaseUrl(adminUrl: string, databaseName: string): string {
  const target = new URL(adminUrl);
  target.pathname = `/${databaseName}`;
  return target.toString();
}

export async function createPgTestDb(): Promise<PgTestDb> {
  const adminUrl = readAdminDatabaseUrl();
  const databaseName = `rr_test_${crypto.randomBytes(6).toString('hex')}`;
  assertSafeTestDbName(databaseName);

  await withAdminClient(adminUrl, async (client) => {
    await client.query(`CREATE DATABASE "${databaseName}"`);
  });

  const databaseUrl = buildTestDatabaseUrl(adminUrl, databaseName);
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 60,
    connectionTimeoutMillis: 10_000,
  });
  pool.on('error', (error) => {
    console.error(`PostgreSQL test pool error (${databaseName}):`, error.message);
  });

  const pgDb = drizzle(pool, { schema, casing: 'snake_case' });
  try {
    await migrate(pgDb, { migrationsFolder });
  } catch (error) {
    await pool.end().catch(() => {});
    await dropDatabaseByName(adminUrl, databaseName).catch(() => {});
    throw error;
  }

  let dropped = false;
  return {
    db: pgDb as unknown as Db,
    pool,
    databaseUrl,
    databaseName,
    async drop(): Promise<void> {
      if (dropped) return;
      assertSafeTestDbName(databaseName);
      dropped = true;
      await pool.end();
      await dropDatabaseByName(adminUrl, databaseName);
    },
  };
}
