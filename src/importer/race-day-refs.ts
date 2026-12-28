import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { chunks } from './batch';

interface ForeignKeyRefRow {
  ref_table: string;
  ref_col: string;
  target_table: string;
}

/**
 * Discovers external foreign-key references pointing to `race_days` or
 * `race_day_stands` (excluding owned internal tables `races` and
 * `race_day_stands`) and returns the subset of `raceDayIds` currently in use.
 * Kept isolated so Phase 3 booking tables can plug in or override cleanly.
 */
export async function findReferencedRaceDayIds(
  tx: Db,
  raceDayIds: readonly number[],
): Promise<Set<number>> {
  const referenced = new Set<number>();
  if (raceDayIds.length === 0) return referenced;

  const fkRes = await tx.execute(sql`
    SELECT
      quote_ident(ns.nspname) || '.' || quote_ident(src.relname) AS ref_table,
      quote_ident(att.attname) AS ref_col,
      tgt.relname AS target_table
    FROM pg_constraint con
    JOIN pg_class src ON src.oid = con.conrelid
    JOIN pg_namespace ns ON ns.oid = src.relnamespace
    JOIN pg_class tgt ON tgt.oid = con.confrelid
    JOIN pg_namespace tgt_ns ON tgt_ns.oid = tgt.relnamespace
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = con.conkey[1]
    WHERE con.contype = 'f'
      AND tgt_ns.nspname = current_schema()
      AND cardinality(con.conkey) = 1
      AND (
        (tgt.relname = 'race_days' AND src.relname NOT IN ('races', 'race_day_stands'))
        OR tgt.relname = 'race_day_stands'
      )
  `);
  const fks = (fkRes as unknown as { rows: ForeignKeyRefRow[] }).rows;
  if (fks.length === 0) return referenced;

  for (const fk of fks) {
    for (const batch of chunks(raceDayIds)) {
      const idList = sql.join(
        batch.map((id) => sql`${id}::int`),
        sql`, `,
      );
      const query =
        fk.target_table === 'race_days'
          ? sql`SELECT DISTINCT t.${sql.raw(fk.ref_col)}::int AS race_day_id FROM ${sql.raw(fk.ref_table)} t WHERE t.${sql.raw(fk.ref_col)} IN (${idList})`
          : sql`SELECT DISTINCT rds.race_day_id::int AS race_day_id FROM ${sql.raw(fk.ref_table)} t JOIN race_day_stands rds ON rds.id = t.${sql.raw(fk.ref_col)} WHERE rds.race_day_id IN (${idList})`;
      const res = await tx.execute(query);
      const rows = (res as unknown as { rows: Array<{ race_day_id: number }> }).rows;
      for (const row of rows) {
        referenced.add(row.race_day_id);
      }
    }
  }

  return referenced;
}
