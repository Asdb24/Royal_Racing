import { sql } from 'drizzle-orm';
import type { Db } from './client';

export async function checkDatabase(database: Db, timeoutMs = 3000): Promise<boolean> {
  const safeTimeoutMs = Math.max(0, timeoutMs);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), safeTimeoutMs);
  });
  const query = Promise.resolve()
    .then(() => database.execute(sql`select 1`))
    .then(
      () => true,
      () => false,
    );

  try {
    return await Promise.race([query, timeout]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}
