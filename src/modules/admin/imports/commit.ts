import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { importPreviews } from '@/db/schema';
import { ImporterValidationError } from '@/importer/errors';
import { IMPORTER_LOCK_KEY, runImportInTx } from '@/importer/orchestrate';
import type { Result, Viewer } from '@/modules/identity';
import { lockAndVerifyActor, requireActor } from '@/modules/access';
import { recordAudit } from '../audit';
import { getDatasetMeta, isImportDatasetType, type ImportDatasetType } from './datasets';
import { parseCsvUploadBytes } from './parse-upload';
import { computeDatasetStateHash, sha256Hex } from './state-hash';
import type { CommitCsvImportError, CommitCsvImportResult } from './types';

class ImportCommitRollback extends Error {
  readonly payload: CommitCsvImportError;
  constructor(payload: CommitCsvImportError) {
    super('Import commit rollback');
    this.payload = payload;
  }
}

export interface CommitCsvImportHooks {
  onBeforeCommit?: () => void | Promise<void>;
}

async function lockAndValidatePreview(
  tdb: Db,
  actorId: string,
  token: string,
  expectedHash: string,
) {
  const rows = await queryRows<{
    id: number;
    token: string;
    actor_id: string;
    dataset_type: string;
    season: number | null;
    file_name: string;
    content_hash: string;
    csv_content: string | null;
    db_state_hash: string;
    retire_missing: boolean;
    overwrite_admin_edits: boolean;
    summary: { missing: string[]; totalRows: number; added: number; changed: number; unchanged: number };
    expires_at: Date | string;
    consumed_at: Date | string | null;
  }>(
    tdb,
    sql`
      SELECT id, token, actor_id, dataset_type, season, file_name, content_hash, csv_content,
             db_state_hash, retire_missing, overwrite_admin_edits, summary, expires_at, consumed_at
      FROM import_previews
      WHERE token = ${token}
      FOR UPDATE
    `,
  );
  const row = rows[0];
  if (!row) throw new ImportCommitRollback('PREVIEW_NOT_FOUND');
  if (row.actor_id !== actorId) throw new ImportCommitRollback('FORBIDDEN');
  if (row.consumed_at !== null) throw new ImportCommitRollback('ALREADY_USED');
  const nowRow = (await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`))[0]!;
  if (new Date(row.expires_at).getTime() <= new Date(nowRow.now).getTime()) {
    throw new ImportCommitRollback('EXPIRED');
  }
  if (row.csv_content === null || row.content_hash !== expectedHash || sha256Hex(row.csv_content) !== row.content_hash) {
    throw new ImportCommitRollback('HASH_MISMATCH');
  }
  if (!isImportDatasetType(row.dataset_type)) {
    throw new ImportCommitRollback('PREVIEW_NOT_FOUND');
  }
  return { ...row, csv_content: row.csv_content, datasetType: row.dataset_type as ImportDatasetType };
}

async function runImportReportInTx(
  tdb: Db,
  preview: Awaited<ReturnType<typeof lockAndValidatePreview>>,
  missingCount: number,
) {
  const season = preview.season ?? undefined;
  const parsed = parseCsvUploadBytes(Buffer.from(preview.csv_content, 'utf8'), preview.datasetType, season);
  if (!parsed.ok) throw new ImportCommitRollback({ code: 'IMPORT_FAILED', issues: parsed.errors });
  const currentStateHash = await computeDatasetStateHash(tdb, preview.datasetType, season, parsed.data);
  if (currentStateHash !== preview.db_state_hash) throw new ImportCommitRollback('DATA_CHANGED_SINCE_PREVIEW');

  let report;
  try {
    report = await runImportInTx(tdb, parsed.data, {
      write: true, allowMissing: false, retireMissing: preview.retire_missing,
      maxRetire: preview.retire_missing ? missingCount : undefined,
      overwriteAdminEdits: preview.overwrite_admin_edits,
    });
  } catch (err) {
    if (err instanceof ImporterValidationError) {
      throw new ImportCommitRollback({ code: 'IMPORT_FAILED', issues: [...err.issues] });
    }
    throw err;
  }
  if (report.adminConflicts && report.adminConflicts.length > 0) throw new ImportCommitRollback({ code: 'ADMIN_CONFLICT', conflicts: report.adminConflicts });
  if (report.blocked && report.blocked.length > 0) throw new ImportCommitRollback({ code: 'RETIRE_BLOCKED', blocked: report.blocked });
  if (!report.ok) throw new ImportCommitRollback('MISSING_ROWS');
  return { parsed, report };
}

async function prelockRaceDaysForImport(tdb: Db, token: string): Promise<void> {
  const metaRows = await queryRows<{ dataset_type: string; season: number | null; csv_content: string | null }>(
    tdb,
    sql`SELECT dataset_type, season, csv_content FROM import_previews WHERE token = ${token}`,
  );
  const metaRow = metaRows[0];
  if (!metaRow || !metaRow.csv_content || !isImportDatasetType(metaRow.dataset_type)) return;
  const datasetMeta = getDatasetMeta(metaRow.dataset_type);
  if (datasetMeta.requiresSeason && metaRow.season !== null) {
    await tdb.execute(sql`
      SELECT id FROM race_days
      WHERE id IN (SELECT race_day_id FROM races WHERE season = ${metaRow.season}::int)
      ORDER BY id FOR UPDATE
    `);
    return;
  }
  if (metaRow.dataset_type === 'venues') {
    const parsed = parseCsvUploadBytes(Buffer.from(metaRow.csv_content, 'utf8'), 'venues');
    if (!parsed.ok || !parsed.data.venues) return;
    const dbVenues = await queryRows<{ slug: string; timezone: string }>(tdb, sql`SELECT slug, timezone FROM venues`);
    const tzBySlug = new Map(dbVenues.map((v) => [v.slug, v.timezone]));
    const changedSlugs = parsed.data.venues
      .filter((entry) => {
        const curTz = tzBySlug.get(entry.data.slug);
        return curTz !== undefined && curTz !== entry.data.timezone;
      })
      .map((entry) => entry.data.slug);
    if (changedSlugs.length > 0) {
      const slugList = sql.join(changedSlugs.map((s) => sql`${s}`), sql`, `);
      await tdb.execute(sql`
        SELECT id FROM race_days
        WHERE status <> 'finished'
          AND venue_id IN (SELECT id FROM venues WHERE slug IN (${slugList}))
        ORDER BY id FOR UPDATE
      `);
    }
  }
}

async function runCommitTx(
  tdb: Db,
  actor: Viewer | null,
  input: { token: string; expectedHash: string; confirmRetireCount?: number },
  hooks?: CommitCsvImportHooks,
): Promise<CommitCsvImportResult> {
  await tdb.execute(sql`SELECT pg_advisory_xact_lock(${IMPORTER_LOCK_KEY})`);
  // Canonical lock order with booking/payments: race_days -> users -> import_previews
  await prelockRaceDaysForImport(tdb, input.token);
  const auth = await lockAndVerifyActor(tdb, actor, 'admin');
  if (!auth.ok) throw new ImportCommitRollback(auth.error);

  const preview = await lockAndValidatePreview(tdb, auth.value.id, input.token, input.expectedHash);
  const missingCount = preview.summary.missing.length;
  if (preview.retire_missing && missingCount > 0 && input.confirmRetireCount !== missingCount) {
    throw new ImportCommitRollback({ code: 'RETIRE_CONFIRM_MISMATCH', expectedCount: missingCount });
  }

  const { parsed, report } = await runImportReportInTx(tdb, preview, missingCount);
  await hooks?.onBeforeCommit?.();

  const fileRep = report.files[0] ?? { file: preview.file_name, added: 0, changed: 0, missing: [], retired: [] };
  const retiredCount = fileRep.retired?.length ?? 0;
  const unchanged = Math.max(0, parsed.rowCount - fileRep.added - fileRep.changed);
  await tdb
    .update(importPreviews)
    .set({ consumedAt: sql`clock_timestamp()`, csvContent: null })
    .where(eq(importPreviews.id, Number(preview.id)));
  await recordAudit(tdb, {
    actorId: auth.value.id, action: 'import.commit', entity: 'import', entityId: preview.file_name, before: null,
    after: { file: preview.file_name, added: fileRep.added, changed: fileRep.changed, unchanged, missing: fileRep.missing.length, retired: retiredCount, contentHash: preview.content_hash },
  });
  return { fileName: preview.file_name, datasetType: preview.datasetType, season: preview.season, added: fileRep.added, changed: fileRep.changed, unchanged, missing: fileRep.missing.length, retired: retiredCount, contentHash: preview.content_hash };
}

export async function commitCsvImport(
  db: Db,
  actor: Viewer | null,
  input: { previewToken: string; expectedHash: string; confirmRetireCount?: number },
  hooks?: CommitCsvImportHooks,
): Promise<Result<CommitCsvImportResult, CommitCsvImportError>> {
  const preAuth = await requireActor(db, actor, 'admin');
  if (!preAuth.ok) return preAuth;
  const token = input.previewToken.trim();
  if (!token) return { ok: false, error: 'PREVIEW_NOT_FOUND' };
  try {
    const value = await db.transaction((tx) => runCommitTx(tx as unknown as Db, actor, { token, expectedHash: input.expectedHash, confirmRetireCount: input.confirmRetireCount }, hooks));
    return { ok: true, value };
  } catch (err) {
    if (err instanceof ImportCommitRollback) return { ok: false, error: err.payload };
    throw err;
  }
}
