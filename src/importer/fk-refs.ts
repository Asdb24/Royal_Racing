import { sql, type SQL } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { chunks } from './batch';

export interface ForeignKeyEdge {
  constraintName: string;
  srcSchema: string;
  srcTable: string;
  srcIdent: string;
  tgtTable: string;
  srcCols: string[];
  tgtCols: string[];
  srcColIdents: string[];
  tgtColIdents: string[];
}

interface RawForeignKeyRow {
  current_schema: string;
  constraint_name: string;
  src_schema: string;
  src_table: string;
  src_ident: string;
  tgt_table: string;
  src_cols: string[];
  tgt_cols: string[];
  src_col_idents: string[];
  tgt_col_idents: string[];
}

function quoteIdent(ident: string): string {
  return `"${ident.replaceAll('"', '""')}"`;
}

function addRefSource(map: Map<number, Set<string>>, id: number, label: string): void {
  const set = map.get(id) ?? new Set<string>();
  set.add(label);
  map.set(id, set);
}

function formatSourceLabel(edge: ForeignKeyEdge, currentSchema: string): string {
  const tbl = edge.srcSchema === currentSchema ? edge.srcTable : `${edge.srcSchema}.${edge.srcTable}`;
  return `${tbl}(${edge.srcCols.join(', ')})`;
}

function joinConditionSql(edge: ForeignKeyEdge, srcAlias: string, tgtAlias: string) {
  return sql.join(
    edge.srcColIdents.map(
      (srcCol, idx) =>
        sql`${sql.raw(`${srcAlias}.${srcCol}`)} = ${sql.raw(`${tgtAlias}.${edge.tgtColIdents[idx]!}`)}`,
    ),
    sql` AND `,
  );
}

function shouldSkipEdge(
  edge: ForeignKeyEdge,
  currentSchema: string,
  excludeInternalSrcTables?: ReadonlySet<string>,
): boolean {
  return (
    excludeInternalSrcTables !== undefined &&
    edge.srcSchema === currentSchema &&
    excludeInternalSrcTables.has(edge.srcTable)
  );
}

export async function loadIncomingForeignKeys(
  tx: Db,
): Promise<{ currentSchema: string; edges: ForeignKeyEdge[] }> {
  const res = await tx.execute(sql`
    SELECT
      current_schema() AS current_schema,
      con.conname AS constraint_name,
      ns.nspname AS src_schema,
      src.relname AS src_table,
      quote_ident(ns.nspname) || '.' || quote_ident(src.relname) AS src_ident,
      tgt.relname AS tgt_table,
      array_agg(satt.attname::text ORDER BY k.ord) AS src_cols,
      array_agg(tatt.attname::text ORDER BY k.ord) AS tgt_cols,
      array_agg(quote_ident(satt.attname::text) ORDER BY k.ord) AS src_col_idents,
      array_agg(quote_ident(tatt.attname::text) ORDER BY k.ord) AS tgt_col_idents
    FROM pg_constraint con
    JOIN pg_class src ON src.oid = con.conrelid
    JOIN pg_namespace ns ON ns.oid = src.relnamespace
    JOIN pg_class tgt ON tgt.oid = con.confrelid
    JOIN pg_namespace tgt_ns ON tgt_ns.oid = tgt.relnamespace
    CROSS JOIN LATERAL unnest(con.conkey, con.confkey) WITH ORDINALITY AS k(src_attnum, tgt_attnum, ord)
    JOIN pg_attribute satt ON satt.attrelid = con.conrelid AND satt.attnum = k.src_attnum
    JOIN pg_attribute tatt ON tatt.attrelid = con.confrelid AND tatt.attnum = k.tgt_attnum
    WHERE con.contype = 'f'
      AND tgt_ns.nspname = current_schema()
    GROUP BY con.oid, con.conname, ns.nspname, src.relname, tgt.relname
  `);
  const rows = (res as unknown as { rows: RawForeignKeyRow[] }).rows;
  const schemaRes =
    rows.length > 0
      ? rows[0]!.current_schema
      : (
          (await tx.execute(sql`SELECT current_schema() AS s`)) as unknown as {
            rows: Array<{ s: string }>;
          }
        ).rows[0]!.s;

  return {
    currentSchema: schemaRes,
    edges: rows.map((r) => ({
      constraintName: r.constraint_name,
      srcSchema: r.src_schema,
      srcTable: r.src_table,
      srcIdent: r.src_ident,
      tgtTable: r.tgt_table,
      srcCols: r.src_cols,
      tgtCols: r.tgt_cols,
      srcColIdents: r.src_col_idents,
      tgtColIdents: r.tgt_col_idents,
    })),
  };
}

function finalizeRefMap(raw: Map<number, Set<string>>): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const [id, set] of raw) {
    out.set(id, [...set].sort());
  }
  return out;
}

function sourceExtraWhere(
  edge: ForeignKeyEdge,
  currentSchema: string,
  excludeSrcWhere?: ReadonlyMap<string, SQL>,
): SQL {
  if (edge.srcSchema !== currentSchema || !excludeSrcWhere) return sql``;
  const pred = excludeSrcWhere.get(edge.srcTable);
  return pred ? sql` AND (${pred})` : sql``;
}

export async function findReferencingSourcesById(
  tx: Db,
  edges: readonly ForeignKeyEdge[],
  currentSchema: string,
  targetTable: string,
  targetIds: readonly number[],
  excludeInternalSrcTables?: ReadonlySet<string>,
  excludeSrcWhere?: ReadonlyMap<string, SQL>,
): Promise<Map<number, string[]>> {
  const found = new Map<number, Set<string>>();
  if (targetIds.length === 0) return new Map();

  for (const edge of edges) {
    if (edge.tgtTable !== targetTable) continue;
    if (shouldSkipEdge(edge, currentSchema, excludeInternalSrcTables)) continue;
    const label = formatSourceLabel(edge, currentSchema);
    const joinCond = joinConditionSql(edge, 's', 't');
    const extra = sourceExtraWhere(edge, currentSchema, excludeSrcWhere);

    for (const batch of chunks(targetIds)) {
      const idList = sql.join(
        batch.map((id) => sql`${id}::int`),
        sql`, `,
      );
      const res = await tx.execute(sql`
        SELECT DISTINCT t.id::int AS target_id
        FROM ${sql.raw(`${quoteIdent(currentSchema)}.${quoteIdent(targetTable)}`)} t
        JOIN ${sql.raw(edge.srcIdent)} s ON ${joinCond}
        WHERE t.id IN (${idList})${extra}
      `);
      for (const row of (res as unknown as { rows: Array<{ target_id: number }> }).rows) {
        addRefSource(found, row.target_id, label);
      }
    }
  }
  return finalizeRefMap(found);
}

export async function findReferencingSourcesViaChild(
  tx: Db,
  edges: readonly ForeignKeyEdge[],
  currentSchema: string,
  childTable: string,
  parentCol: string,
  parentIds: readonly number[],
  excludeInternalSrcTables?: ReadonlySet<string>,
  excludeSrcWhere?: ReadonlyMap<string, SQL>,
): Promise<Map<number, string[]>> {
  const found = new Map<number, Set<string>>();
  if (parentIds.length === 0) return new Map();

  for (const edge of edges) {
    if (edge.tgtTable !== childTable) continue;
    if (shouldSkipEdge(edge, currentSchema, excludeInternalSrcTables)) continue;
    const label = formatSourceLabel(edge, currentSchema);
    const joinCond = joinConditionSql(edge, 's', 'c');
    const extra = sourceExtraWhere(edge, currentSchema, excludeSrcWhere);

    for (const batch of chunks(parentIds)) {
      const idList = sql.join(
        batch.map((id) => sql`${id}::int`),
        sql`, `,
      );
      const res = await tx.execute(sql`
        SELECT DISTINCT ${sql.raw(`c.${quoteIdent(parentCol)}`)}::int AS parent_id
        FROM ${sql.raw(`${quoteIdent(currentSchema)}.${quoteIdent(childTable)}`)} c
        JOIN ${sql.raw(edge.srcIdent)} s ON ${joinCond}
        WHERE ${sql.raw(`c.${quoteIdent(parentCol)}`)} IN (${idList})${extra}
      `);
      for (const row of (res as unknown as { rows: Array<{ parent_id: number }> }).rows) {
        addRefSource(found, row.parent_id, label);
      }
    }
  }
  return finalizeRefMap(found);
}

export async function findReferencingSourcesForPairs(
  tx: Db,
  edges: readonly ForeignKeyEdge[],
  currentSchema: string,
  targetTable: string,
  colA: string,
  colB: string,
  pairs: readonly (readonly [number, number])[],
): Promise<Map<string, string[]>> {
  const found = new Map<string, Set<string>>();
  if (pairs.length === 0) return new Map();

  for (const edge of edges) {
    if (edge.tgtTable !== targetTable) continue;
    const label = formatSourceLabel(edge, currentSchema);
    const joinCond = joinConditionSql(edge, 's', 't');

    for (const batch of chunks(pairs)) {
      const tuples = sql.join(
        batch.map(([a, b]) => sql`(${a}::int, ${b}::int)`),
        sql`, `,
      );
      const res = await tx.execute(sql`
        SELECT DISTINCT ${sql.raw(`t.${quoteIdent(colA)}`)}::int AS col_a, ${sql.raw(`t.${quoteIdent(colB)}`)}::int AS col_b
        FROM ${sql.raw(`${quoteIdent(currentSchema)}.${quoteIdent(targetTable)}`)} t
        JOIN ${sql.raw(edge.srcIdent)} s ON ${joinCond}
        WHERE (${sql.raw(`t.${quoteIdent(colA)}`)}, ${sql.raw(`t.${quoteIdent(colB)}`)}) IN (${tuples})
      `);
      for (const row of (res as unknown as { rows: Array<{ col_a: number; col_b: number }> }).rows) {
        const key = `${row.col_a}|${row.col_b}`;
        const set = found.get(key) ?? new Set<string>();
        set.add(label);
        found.set(key, set);
      }
    }
  }
  const out = new Map<string, string[]>();
  for (const [key, set] of found) out.set(key, [...set].sort());
  return out;
}
