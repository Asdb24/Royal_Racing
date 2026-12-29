import { drizzle } from 'drizzle-orm/node-postgres';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import pg from 'pg';
import { env } from '@/env';
import * as schema from './schema';

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

let instance: Db | undefined;

export function db(): Db {
  if (!instance) {
    const pool = new pg.Pool({
      connectionString: env().DATABASE_URL,
      connectionTimeoutMillis: 2000,
      statement_timeout: 30_000,
      query_timeout: 35_000,
      idle_in_transaction_session_timeout: 30_000,
    });
    pool.on('error', (error) => {
      console.error('PostgreSQL pool error:', error.message);
    });
    instance = drizzle(pool, { schema, casing: 'snake_case' });
  }
  return instance;
}
