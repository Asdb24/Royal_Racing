import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import type { Db } from '@/db/client';
import { getRootErrorMessage } from '@/db/error';
import * as schema from '@/db/schema';
import { databaseEnv } from '@/env';
import { projectSeason } from '@/modules/race-days';
import { ImporterValidationError } from './errors';
import { formatImporterIssueVi, formatRetireBlockVi } from './format-vi';
import { importAll, type ImportReport } from './plan';
import { notifyCacheRevalidation, selectChangedImportFiles, type RevalidationResult } from './revalidate';
import type { AdminEditConflict, FileImportReport } from './types';

type RevalidateOpts = Parameters<typeof notifyCacheRevalidation>[1];

function logRevalidation(reval: RevalidationResult): void {
  if (reval.status === 'revalidated') {
    console.log(`cache revalidated: ${reval.tags.join(', ')}`);
  } else if (reval.status === 'unreachable') {
    console.log(`cache revalidation skipped (server unreachable): ${reval.message}`);
  } else if (reval.status === 'failed') {
    console.warn(`cache revalidation failed: HTTP ${reval.httpStatus}`);
  }
}

export async function revalidateAfterImport(
  files: readonly FileImportReport[],
  opts?: RevalidateOpts,
): Promise<RevalidationResult | null> {
  const changed = selectChangedImportFiles(files);
  if (changed.length === 0) return null;
  const reval = await notifyCacheRevalidation(changed, opts);
  logRevalidation(reval);
  return reval;
}

export async function revalidateAfterProject(
  toYear: number,
  created: number,
  opts?: RevalidateOpts,
): Promise<RevalidationResult | null> {
  if (created <= 0) return null;
  const reval = await notifyCacheRevalidation([{ file: `seasons/${toYear}.csv` }], opts);
  logRevalidation(reval);
  return reval;
}

function formatAdminEditLines(heading: string, edits: readonly AdminEditConflict[] = []): string[] {
  if (edits.length === 0) return [];
  return [heading, ...edits.map((c) => `  - ${c.file}${c.line ? ` line ${c.line}` : ''} [${c.key}] (${c.table})`)];
}

function formatKeptExistingLines(report: ImportReport): string[] {
  const lines: string[] = [];
  const withMissing = report.files.filter((f) => f.missing.length > 0);
  if (withMissing.length > 0) {
    lines.push('kept existing rows not in CSV:');
    for (const f of withMissing) {
      lines.push(`  - ${f.file}: ${f.missing.join(', ')}`);
    }
  }
  return lines;
}

export function formatReport(report: ImportReport): string {
  if (report.files.length === 0) {
    return 'No CSV files found to import.';
  }
  const lines = report.files.map((f) => {
    const missingText =
      f.missing.length > 0 ? ` missing=${f.missing.length} [${f.missing.join(', ')}]` : ' missing=0';
    const retiredText =
      f.retired !== undefined
        ? f.retired.length > 0
          ? ` retired=${f.retired.length} [${f.retired.join(', ')}]`
          : ' retired=0'
        : '';
    return `${f.file}: added=${f.added} changed=${f.changed}${missingText}${retiredText}`;
  });
  lines.push(
    ...formatAdminEditLines('kept admin edits:', report.keptAdminEdits),
    ...formatAdminEditLines('admin edits lost because every race of the day moved away:', report.lostAdminEdits),
  );
  if (report.keptExisting) {
    lines.push(...formatKeptExistingLines(report));
    lines.push(`status: ${report.ok ? 'OK' : 'FAILED'}`);
  } else if (report.adminConflicts && report.adminConflicts.length > 0) {
    lines.push('admin edit conflicts:');
    for (const c of report.adminConflicts) {
      lines.push(`  - ${c.file}${c.line ? ` line ${c.line}` : ''} [${c.key}] (${c.table}) was edited by admin`);
    }
    lines.push('status: FAILED (admin edit conflicts; pass --overwrite-admin-edits to overwrite)');
  } else if (report.blocked && report.blocked.length > 0) {
    lines.push('blocked references:');
    for (const b of report.blocked) {
      lines.push(`  - ${formatRetireBlockVi(b)}`);
    }
    lines.push('status: FAILED (retire blocked)');
  } else {
    lines.push(`status: ${report.ok ? 'OK' : 'FAILED (missing rows detected)'}`);
  }
  return lines.join('\n');
}

function parseDirArg(args: readonly string[]): string {
  const idx = args.indexOf('--dir');
  if (idx !== -1 && args[idx + 1]) {
    return path.resolve(args[idx + 1]!);
  }
  return path.resolve('data');
}

async function runProjectCommand(database: Db, args: readonly string[]): Promise<void> {
  const toRaw = args[1];
  const toYear = toRaw !== undefined && /^\d{4}$/.test(toRaw) ? Number(toRaw) : NaN;
  if (!Number.isInteger(toYear)) {
    throw new Error('Usage: cli.ts project <toYear> [--from <fromYear>]');
  }
  const fromIdx = args.indexOf('--from');
  const fromYear =
    fromIdx !== -1 && args[fromIdx + 1] !== undefined
      ? Number(args[fromIdx + 1])
      : toYear - 1;
  const result = await projectSeason(database, fromYear, toYear);
  for (const warning of result.warnings) {
    console.warn(warning);
  }
  console.log(`Projected season ${fromYear} -> ${toYear}: created=${result.created}`);
  await revalidateAfterProject(toYear, result.created);
}

export function parseMaxRetireArg(args: readonly string[]): number | undefined {
  let raw: string | undefined;
  let seen = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--max-retire') {
      if (seen) throw new Error('Duplicate --max-retire flag');
      seen = true;
      raw = args[i + 1];
      i++;
    } else if (arg.startsWith('--max-retire=')) {
      if (seen) throw new Error('Duplicate --max-retire flag');
      seen = true;
      raw = arg.slice('--max-retire='.length);
    }
  }
  if (!seen) return undefined;
  if (raw === undefined || !/^\d+$/.test(raw)) {
    throw new Error('--max-retire requires a non-negative integer');
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) {
    throw new Error('--max-retire value is out of safe integer range');
  }
  return value;
}

export interface ParsedImportCliFlags {
  dir: string;
  allowMissing: boolean;
  retireMissing: boolean;
  overwriteAdminEdits: boolean;
  keepExisting: boolean;
  maxRetire: number | undefined;
}

export function parseImportCliFlags(args: readonly string[]): ParsedImportCliFlags {
  const dir = parseDirArg(args);
  const allowMissing = args.includes('--allow-missing');
  const retireMissing = args.includes('--retire-missing');
  const overwriteAdminEdits = args.includes('--overwrite-admin-edits');
  const keepExisting = args.includes('--keep-existing');
  const maxRetire = parseMaxRetireArg(args);
  if (allowMissing && retireMissing) {
    throw new Error('Cannot combine --allow-missing and --retire-missing');
  }
  if (keepExisting && (allowMissing || retireMissing || overwriteAdminEdits)) {
    throw new Error('Cannot combine --keep-existing with --allow-missing, --retire-missing, or --overwrite-admin-edits');
  }
  return { dir, allowMissing, retireMissing, overwriteAdminEdits, keepExisting, maxRetire };
}

async function runCli(): Promise<void> {
  const args = process.argv.slice(2);
  const command = args[0];
  if (command !== 'check' && command !== 'import' && command !== 'project') {
    throw new Error(
      'Usage: cli.ts <check|import> [--dir <path>] [--keep-existing | --allow-missing | --retire-missing [--max-retire <n>]] [--overwrite-admin-edits] | project <toYear> [--from <fromYear>]',
    );
  }

  const pool = new pg.Pool({
    connectionString: databaseEnv().DATABASE_URL,
    connectionTimeoutMillis: 5000,
  });

  try {
    const database = drizzle(pool, { schema, casing: 'snake_case' }) as unknown as Db;

    if (command === 'project') {
      await runProjectCommand(database, args);
      return;
    }

    const flags = parseImportCliFlags(args.slice(1));
    const write = command === 'import';

    const report = await importAll(database, flags.dir, { write, ...flags });
    console.log(formatReport(report));
    if (!report.ok) {
      process.exitCode = 1;
    } else if (write) {
      await revalidateAfterImport(report.files);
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
    if (err instanceof ImporterValidationError) {
      console.error(err.issues.map(formatImporterIssueVi).join('\n'));
    } else {
      console.error(getRootErrorMessage(err));
    }
    process.exitCode = 1;
  });
}
