import type { SQL } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import pg from 'pg';
import { databaseEnv } from '@/env';
import { logEvent } from '@/lib/logger';
import * as schema from './schema';

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export async function queryRows<T>(database: Db, query: SQL): Promise<T[]> {
  const result = await database.execute(query);
  return (result as unknown as { rows: T[] }).rows;
}

let instance: Db | undefined;

export function db(): Db {
  if (!instance) {
    const pool = new pg.Pool({
      connectionString: databaseEnv().DATABASE_URL,
      connectionTimeoutMillis: 5000,
      statement_timeout: 30_000,
      query_timeout: 35_000,
      idle_in_transaction_session_timeout: 30_000,
    });
    pool.on('error', (error) => {
      logEvent('error', 'db.pool_error', { errorName: error.name, error });
    });
    instance = drizzle(pool, { schema, casing: 'snake_case' });
  }
  return instance;
}
