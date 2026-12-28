import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import type { Db } from '@/db/client';
import * as schema from '@/db/schema';
import { env } from '@/env';
import { importAll, type ImportReport } from './plan';

function formatReport(report: ImportReport): string {
  if (report.files.length === 0) {
    return 'No CSV files found to import.';
  }
  const lines = report.files.map((f) => {
    const missingText =
      f.missing.length > 0 ? ` missing=${f.missing.length} [${f.missing.join(', ')}]` : ' missing=0';
    return `${f.file}: added=${f.added} changed=${f.changed}${missingText}`;
  });
  lines.push(`status: ${report.ok ? 'OK' : 'FAILED (missing rows detected)'}`);
  return lines.join('\n');
}

function parseDirArg(args: readonly string[]): string {
  const idx = args.indexOf('--dir');
  if (idx !== -1 && args[idx + 1]) {
    return path.resolve(args[idx + 1]!);
  }
  return path.resolve('data');
}

async function runCli(): Promise<void> {
  const args = process.argv.slice(2);
  const command = args[0];
  if (command !== 'check' && command !== 'import') {
    throw new Error('Usage: cli.ts <check|import> [--dir <path>] [--allow-missing]');
  }

  const dir = parseDirArg(args.slice(1));
  const allowMissing = args.includes('--allow-missing');
  const write = command === 'import';

  const pool = new pg.Pool({
    connectionString: env().DATABASE_URL,
    connectionTimeoutMillis: 5000,
  });

  try {
    const database = drizzle(pool, { schema, casing: 'snake_case' }) as unknown as Db;
    const report = await importAll(database, dir, { write, allowMissing });
    console.log(formatReport(report));
    if (!report.ok) {
      process.exitCode = 1;
    }
  } finally {
    await pool.end();
  }
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  runCli().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
