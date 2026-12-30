import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { prelockRaceDaysForImportData } from '@/importer/prelock';
import { getDatasetMeta, isImportDatasetType } from './datasets';
import { parseCsvUploadBytes } from './parse-upload';

/** Bookings lock the race day before the user, so an import takes every race day it may write first. */
export async function prelockRaceDaysForImport(tdb: Db, token: string): Promise<void> {
  const [preview] = await queryRows<{ dataset_type: string; season: number | null; csv_content: string | null }>(
    tdb,
    sql`SELECT dataset_type, season, csv_content FROM import_previews WHERE token = ${token}`,
  );
  if (!preview?.csv_content || !isImportDatasetType(preview.dataset_type)) return;
  if (getDatasetMeta(preview.dataset_type).requiresSeason) {
    if (preview.season !== null) await prelockRaceDaysForImportData(tdb, { seasons: [preview.season] });
    return;
  }
  if (preview.dataset_type !== 'venues') return;
  const parsed = parseCsvUploadBytes(Buffer.from(preview.csv_content, 'utf8'), 'venues');
  if (parsed.ok) await prelockRaceDaysForImportData(tdb, { venues: (parsed.data.venues ?? []).map((row) => row.data) });
}
