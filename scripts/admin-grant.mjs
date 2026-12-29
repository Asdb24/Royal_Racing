import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { databaseEnv } from '@/env';
import * as schema from '@/db/schema';
import { grantAdminByEmail } from '@/modules/admin';

async function main() {
  const email = process.argv[2]?.trim() ?? '';
  if (!email) {
    console.error('Usage: npm run admin:grant -- <email>');
    process.exitCode = 1;
    return;
  }

  const pool = new pg.Pool({
    connectionString: databaseEnv().DATABASE_URL,
    connectionTimeoutMillis: 5000,
  });

  try {
    const db = drizzle(pool, { schema, casing: 'snake_case' });
    const result = await grantAdminByEmail(db, email);
    if (!result.ok) {
      console.error(`admin:grant failed: ${result.error}`);
      process.exitCode = 1;
      return;
    }
    const status = result.value.changed ? 'promoted to admin' : 'already admin';
    console.log(`${result.value.id} (${result.value.name}): ${status}`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('admin:grant error:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
