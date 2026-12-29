import crypto from 'node:crypto';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { importPreviews } from '@/db/schema';
import { escapeDisplaySnippet } from '@/importer/csv-safety';
import { runImport } from '@/importer/orchestrate';
import type { Result, Viewer } from '@/modules/identity';
import { requireActor } from '../actor';
import { getDatasetMeta, isImportDatasetType, resolveDatasetFilename } from './datasets';
import { parseCsvUploadBytes } from './parse-upload';
import { computeDatasetStateHash, sha256Hex } from './state-hash';
import {
  PREVIEW_TTL_MINUTES,
  type ImportPreviewResult,
  type ImportRowError,
  type PreviewCsvImportError,
} from './types';

function parsePlannerErrorToRowErrors(message: string): ImportRowError[] {
  return message
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      const m = /dòng\s+(\d+)/i.exec(line);
      return {
        line: m ? Number(m[1]) : null,
        column: null,
        code: 'REF_ERROR' as const,
        message: escapeDisplaySnippet(line, 240),
        fixHint: 'Check the referenced slug, status, or existing bookings before importing again.',
      };
    });
}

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
    retireMissing: boolean;
    overwriteAdminEdits: boolean;
    summary: ImportPreviewResult['summary'];
  },
) {
  const contentHash = sha256Hex(ctx.normalizedText);
  const dbStateHash = await computeDatasetStateHash(db, ctx.datasetType, ctx.season);
  const token = crypto.randomBytes(24).toString('base64url');
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + PREVIEW_TTL_MINUTES * 60_000);
  await db.insert(importPreviews).values({
    token, actorId: ctx.actorId, datasetType: ctx.datasetType, season: ctx.season ?? null,
    fileName: ctx.fileName, originalFilename: ctx.originalFilename, contentHash,
    csvContent: ctx.normalizedText, dbStateHash, retireMissing: ctx.retireMissing,
    overwriteAdminEdits: ctx.overwriteAdminEdits, summary: ctx.summary, createdAt, expiresAt,
  });
  return { previewToken: token, contentHash, expiresAt };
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
  const retireMissing = input.retireMissing === true;
  const overwriteAdminEdits = input.overwriteAdminEdits === true;
  const base = emptyPreview(input.datasetType, season ?? null, input.originalFilename, retireMissing, overwriteAdminEdits);
  const parsed = parseCsvUploadBytes(input.bytes, input.datasetType, season);
  if (!parsed.ok) return { ok: true, value: { ...base, errors: parsed.errors } };

  let report;
  try {
    report = await runImport(db, parsed.data, {
      write: false, allowMissing: false, retireMissing,
      maxRetire: retireMissing ? parsed.rowCount + 100_000 : undefined, overwriteAdminEdits,
    });
  } catch (err) {
    return { ok: true, value: { ...base, sampleRows: parsed.sampleRows, summary: { ...base.summary, totalRows: parsed.rowCount }, errors: parsePlannerErrorToRowErrors(err instanceof Error ? err.message : String(err)) } };
  }
  const fileRep = report.files[0] ?? { file: parsed.fileName, added: 0, changed: 0, missing: [] };
  const summary = { file: fileRep.file, added: fileRep.added, changed: fileRep.changed, unchanged: Math.max(0, parsed.rowCount - fileRep.added - fileRep.changed), missing: fileRep.missing, totalRows: parsed.rowCount };
  const blocked = report.blocked ?? [];
  const adminConflicts = report.adminConflicts ?? [];
  const canCommit = report.ok && blocked.length === 0 && adminConflicts.length === 0 && !(fileRep.missing.length > 0 && !retireMissing);
  if (!canCommit) return { ok: true, value: { ...base, summary, sampleRows: parsed.sampleRows, blocked, adminConflicts } };

  const persisted = await persistPreviewToken(db, {
    actorId: auth.value.id, datasetType: input.datasetType, season, fileName: parsed.fileName,
    originalFilename: base.originalFilename, normalizedText: parsed.normalizedText,
    retireMissing, overwriteAdminEdits, summary,
  });
  return { ok: true, value: { ...base, summary, sampleRows: parsed.sampleRows, blocked, adminConflicts, canCommit: true, ...persisted } };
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
