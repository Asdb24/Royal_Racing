import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import type { Db } from './client';
import * as schema from './schema';

const migrationsFolder = path.resolve(import.meta.dirname, '../../drizzle');

export async function createTestDbWithClient(): Promise<{ db: Db; client: PGlite }> {
  const client = new PGlite();
  const pgliteDb = drizzle(client, { schema, casing: 'snake_case' });
  await migrate(pgliteDb, { migrationsFolder });
  return { db: pgliteDb as unknown as Db, client };
}

export async function createTestDb(): Promise<Db> {
  const { db } = await createTestDbWithClient();
  return db;
}
