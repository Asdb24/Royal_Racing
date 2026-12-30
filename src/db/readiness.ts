import fs from 'node:fs';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { logEvent } from '@/lib/logger';
import { OUTBOX_MAX_ATTEMPTS } from '@/modules/outbox';
import { queryRows, type Db } from './client';

const JOURNAL_PATH = path.resolve(process.cwd(), 'drizzle/meta/_journal.json');

export interface ReadinessReport {
  status: 'ok' | 'degraded' | 'not_ready';
  database: 'ok' | 'fail';
  migrations: 'ok' | 'pending' | 'unknown';
  deadJobs: number | null;
}

function readExpectedMigrationCount(journalPath?: string): number {
  const targetPath = journalPath ?? JOURNAL_PATH;
  const raw = JSON.parse(fs.readFileSync(targetPath, 'utf8')) as {
    entries?: unknown[];
  };
  return Array.isArray(raw.entries) ? raw.entries.length : 0;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  const safeMs = Math.max(0, timeoutMs);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), safeMs);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

async function queryReadiness(
  database: Db,
  expectedMigrations: number,
): Promise<ReadinessReport> {
  await database.execute(sql`select 1`);
  let migrations: ReadinessReport['migrations'] = 'pending';
  try {
    const migRows = await queryRows<{ c: number }>(
      database,
      sql`SELECT count(*)::int AS c FROM drizzle.__drizzle_migrations`,
    );
    const applied = Number(migRows[0]?.c ?? 0);
    migrations = applied >= expectedMigrations ? 'ok' : 'pending';
  } catch {
    migrations = 'pending';
  }

  let deadJobs: number | null = 0;
  try {
    const deadRows = await queryRows<{ c: number }>(
      database,
      sql`SELECT count(*)::int AS c FROM outbox WHERE done_at IS NULL AND attempts >= ${OUTBOX_MAX_ATTEMPTS}`,
    );
    deadJobs = Number(deadRows[0]?.c ?? 0);
  } catch {
    deadJobs = null;
  }

  if (migrations !== 'ok') {
    return { status: 'not_ready', database: 'ok', migrations, deadJobs };
  }
  const status = deadJobs !== null && deadJobs > 0 ? 'degraded' : 'ok';
  return { status, database: 'ok', migrations, deadJobs };
}

export async function checkReadiness(
  database: Db,
  opts: { expectedMigrations?: number; timeoutMs?: number; journalPath?: string } = {},
): Promise<ReadinessReport> {
  const timeoutMs = opts.timeoutMs ?? 3000;
  try {
    const expectedMigrations = opts.expectedMigrations ?? readExpectedMigrationCount(opts.journalPath);
    return await withTimeout(queryReadiness(database, expectedMigrations), timeoutMs);
  } catch (err) {
    logEvent('error', 'readiness.failed', { errorName: err instanceof Error ? err.name : 'UnknownError', error: err });
    return {
      status: 'not_ready',
      database: 'fail',
      migrations: 'unknown',
      deadJobs: null,
    };
  }
}
