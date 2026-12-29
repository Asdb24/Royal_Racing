import crypto from 'node:crypto';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { escapeDisplaySnippet } from '@/importer/csv-safety';
import { ImporterValidationError } from '@/importer/errors';
import { runImport } from '@/importer/orchestrate';
import type { LoadedImportData } from '@/importer/types';
import type { Result, Viewer } from '@/modules/identity';
import { requireActor } from '@/modules/access';
import { getDatasetMeta, isImportDatasetType, resolveDatasetFilename } from './datasets';
import { parseCsvUploadBytes } from './parse-upload';
import { computeDatasetStateHash, sha256Hex } from './state-hash';
import {
  MAX_ACTIVE_PREVIEWS_PER_ACTOR,
  PREVIEW_TTL_MINUTES,
  type ImportPreviewResult,
  type PreviewCsvImportError,
} from './types';

function emptyPreview(
  datasetType: ImportPreviewResult['datasetType'],
  season: number | null,
  originalFilename: string,
  retireMissing: boolean,
  overwriteAdminEdits: boolean,
): ImportPreviewResult {
  return {
    datasetType,
    season,
    fileName: resolveDatasetFilename(datasetType, season ?? undefined),
    originalFilename: escapeDisplaySnippet(originalFilename || 'upload.csv', 120),
    summary: {
      file: resolveDatasetFilename(datasetType, season ?? undefined),
      added: 0,
      changed: 0,
      unchanged: 0,
      missing: [],
      totalRows: 0,
    },
    sampleRows: [],
    errors: [],
    blocked: [],
    adminConflicts: [],
    retireMissing,
    overwriteAdminEdits,
    canCommit: false,
  };
}

async function persistPreviewToken(
  db: Db,
  ctx: {
    actorId: string;
    datasetType: ImportPreviewResult['datasetType'];
    season: number | undefined;
    fileName: string;
    originalFilename: string;
    normalizedText: string;
    data: LoadedImportData;
    retireMissing: boolean;
    overwriteAdminEdits: boolean;
    summary: ImportPreviewResult['summary'];
  },
) {
  const contentHash = sha256Hex(ctx.normalizedText);
  const dbStateHash = await computeDatasetStateHash(db, ctx.datasetType, ctx.season, ctx.data);
  const token = crypto.randomBytes(24).toString('base64url');
  const summaryJson = JSON.stringify(ctx.summary);

  const expiresAt = await db.transaction(async (tx) => {
    const tdb = tx as unknown as Db;
    await tdb.execute(sql`SELECT id FROM users WHERE id = ${ctx.actorId} FOR UPDATE`);
    const inserted = await queryRows<{ expires_at: Date | string }>(
      tdb,
      sql`
        WITH ts AS (SELECT clock_timestamp() AS now)
        INSERT INTO import_previews (
          token, actor_id, dataset_type, season, file_name, original_filename,
          content_hash, csv_content, db_state_hash, retire_missing,
          overwrite_admin_edits, summary, created_at, expires_at
        )
        SELECT
          ${token}, ${ctx.actorId}, ${ctx.datasetType}, ${ctx.season ?? null}::int,
          ${ctx.fileName}, ${ctx.originalFilename}, ${contentHash}, ${ctx.normalizedText},
          ${dbStateHash}, ${ctx.retireMissing}::boolean, ${ctx.overwriteAdminEdits}::boolean,
          ${summaryJson}::jsonb, ts.now,
          ts.now + (${PREVIEW_TTL_MINUTES}::int * interval '1 minute')
        FROM ts
        RETURNING expires_at
      `,
    );
    await tdb.execute(sql`
      DELETE FROM import_previews
      WHERE id IN (
        SELECT id FROM import_previews
        WHERE actor_id = ${ctx.actorId}
          AND consumed_at IS NULL
          AND expires_at > clock_timestamp()
        ORDER BY created_at DESC, id DESC
        OFFSET ${MAX_ACTIVE_PREVIEWS_PER_ACTOR}
      )
    `);
    return new Date(inserted[0]!.expires_at);
  });

  return { previewToken: token, contentHash, expiresAt };
}

async function buildDryRunPreview(
  db: Db,
  actorId: string,
  base: ImportPreviewResult,
  parsed: Extract<ReturnType<typeof parseCsvUploadBytes>, { ok: true }>,
  season: number | undefined,
): Promise<ImportPreviewResult> {
  let report;
  try {
    report = await runImport(db, parsed.data, {
      write: false,
      allowMissing: false,
      retireMissing: base.retireMissing,
      maxRetire: base.retireMissing ? parsed.rowCount + 100_000 : undefined,
      overwriteAdminEdits: base.overwriteAdminEdits,
    });
  } catch (err) {
    if (err instanceof ImporterValidationError) {
      return {
        ...base,
        sampleRows: parsed.sampleRows,
        summary: { ...base.summary, totalRows: parsed.rowCount },
        errors: [...err.issues],
      };
    }
    throw err;
  }
  const fileRep = report.files[0] ?? { file: parsed.fileName, added: 0, changed: 0, missing: [] };
  const summary = {
    file: fileRep.file,
    added: fileRep.added,
    changed: fileRep.changed,
    unchanged: Math.max(0, parsed.rowCount - fileRep.added - fileRep.changed),
    missing: fileRep.missing,
    totalRows: parsed.rowCount,
  };
  const blocked = report.blocked ?? [];
  const adminConflicts = report.adminConflicts ?? [];
  const canCommit = report.ok && blocked.length === 0 && adminConflicts.length === 0 && !(fileRep.missing.length > 0 && !base.retireMissing);
  if (!canCommit) {
    return { ...base, summary, sampleRows: parsed.sampleRows, blocked, adminConflicts };
  }
  const persisted = await persistPreviewToken(db, {
    actorId, datasetType: base.datasetType, season, fileName: parsed.fileName,
    originalFilename: base.originalFilename, normalizedText: parsed.normalizedText, data: parsed.data,
    retireMissing: base.retireMissing, overwriteAdminEdits: base.overwriteAdminEdits, summary,
  });
  return { ...base, summary, sampleRows: parsed.sampleRows, blocked, adminConflicts, canCommit: true, ...persisted };
}

export async function previewCsvImport(
  db: Db,
  actor: Viewer | null,
  input: {
    datasetType: string;
    season?: number;
    originalFilename: string;
    bytes: Uint8Array;
    retireMissing?: boolean;
    overwriteAdminEdits?: boolean;
  },
): Promise<Result<ImportPreviewResult, PreviewCsvImportError>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;
  if (!isImportDatasetType(input.datasetType)) return { ok: false, error: 'INVALID_DATASET' };

  const meta = getDatasetMeta(input.datasetType);
  const season = meta.requiresSeason ? input.season : undefined;
  if (meta.requiresSeason && (!season || !Number.isInteger(season) || season < 2000 || season > 2100)) {
    return { ok: false, error: 'INVALID_SEASON' };
  }
  const base = emptyPreview(
    input.datasetType, season ?? null, input.originalFilename,
    input.retireMissing === true, input.overwriteAdminEdits === true,
  );
  const parsed = parseCsvUploadBytes(input.bytes, input.datasetType, season);
  if (!parsed.ok) return { ok: true, value: { ...base, errors: parsed.errors } };
  return { ok: true, value: await buildDryRunPreview(db, auth.value.id, base, parsed, season) };
}

export async function getStoredImportPreview(
  db: Db,
  actor: Viewer | null,
  token: string,
): Promise<ImportPreviewResult | undefined> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return undefined;
  const trimmed = token.trim();
  if (!trimmed) return undefined;
  const rows = await queryRows<{
    token: string;
    dataset_type: string;
    season: number | null;
    file_name: string;
    original_filename: string;
    content_hash: string;
    retire_missing: boolean;
    overwrite_admin_edits: boolean;
    summary: ImportPreviewResult['summary'];
    expires_at: Date | string;
  }>(
    db,
    sql`
      SELECT token, dataset_type, season, file_name, original_filename, content_hash,
             retire_missing, overwrite_admin_edits, summary, expires_at
      FROM import_previews
      WHERE token = ${trimmed}
        AND actor_id = ${auth.value.id}
        AND consumed_at IS NULL
        AND expires_at > clock_timestamp()
    `,
  );
  const row = rows[0];
  if (!row || !isImportDatasetType(row.dataset_type)) return undefined;
  return {
    datasetType: row.dataset_type,
    season: row.season,
    fileName: row.file_name,
    originalFilename: row.original_filename,
    summary: row.summary,
    sampleRows: [],
    errors: [],
    blocked: [],
    adminConflicts: [],
    retireMissing: Boolean(row.retire_missing),
    overwriteAdminEdits: Boolean(row.overwrite_admin_edits),
    canCommit: true,
    previewToken: row.token,
    contentHash: row.content_hash,
    expiresAt: new Date(row.expires_at),
  };
}
