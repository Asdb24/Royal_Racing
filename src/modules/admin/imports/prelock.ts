import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { prelockRaceDaysForImportData } from '@/importer/prelock';
import { getDatasetMeta, isImportDatasetType } from './datasets';
import { parseCsvUploadBytes, type ParseUploadResult } from './parse-upload';

/** Bookings lock the race day before the user, so an import takes every race day it may write first. */
export async function prelockRaceDaysForImport(
  tdb: Db,
  token: string,
  actorId?: string,
): Promise<ParseUploadResult | undefined> {
  if (!actorId) return undefined;
  const [preview] = await queryRows<{ dataset_type: string; season: number | null; csv_content: string | null }>(
    tdb,
    sql`
      SELECT dataset_type, season, csv_content
      FROM import_previews
      WHERE token = ${token}
        AND actor_id = ${actorId}
        AND consumed_at IS NULL
        AND expires_at > clock_timestamp()
    `,
  );
  if (!preview?.csv_content || !isImportDatasetType(preview.dataset_type)) return undefined;
  if (getDatasetMeta(preview.dataset_type).requiresSeason) {
    if (preview.season !== null) await prelockRaceDaysForImportData(tdb, { seasons: [preview.season] });
    return undefined;
  }
  if (preview.dataset_type !== 'venues') return undefined;
  const parsed = parseCsvUploadBytes(Buffer.from(preview.csv_content, 'utf8'), 'venues');
  if (parsed.ok) await prelockRaceDaysForImportData(tdb, { venues: (parsed.data.venues ?? []).map((row) => row.data) });
  return parsed;
}
