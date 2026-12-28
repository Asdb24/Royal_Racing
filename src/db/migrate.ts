import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { databaseEnv } from '@/env';
import * as schema from './schema';

const migrationsFolder = path.resolve(import.meta.dirname, '../../drizzle');

export async function runMigrations(databaseUrl?: string): Promise<void> {
  const connectionString = databaseUrl ?? databaseEnv().DATABASE_URL;
  const pool = new pg.Pool({
    connectionString,
    connectionTimeoutMillis: 5000,
  });
  try {
    const db = drizzle(pool, { schema, casing: 'snake_case' });
    await migrate(db, { migrationsFolder });
  } finally {
    await pool.end();
  }
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  runMigrations()
    .then(() => {
      console.log('Migrations applied successfully.');
    })
    .catch((err: unknown) => {
      console.error('Migration failed:', err instanceof Error ? err.message : err);
      process.exitCode = 1;
    });
}
