import { sql, type SQL } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';

/** One line per row, in key order, squeezed into a single md5 by the database. */
export async function digestRows(
  db: Db,
  label: string,
  spec: { columns: SQL; from: SQL; orderBy: SQL },
): Promise<string> {
  const [row] = await queryRows<{ h: string }>(
    db,
    sql`
      SELECT md5(COALESCE(string_agg(jsonb_build_array(${spec.columns})::text, E'\n' ORDER BY ${spec.orderBy}), '')) AS h
      FROM ${spec.from}
    `,
  );
  return `${label}:${row?.h ?? 'empty'}`;
}

export function textArray(values: Iterable<string>): SQL {
  return sql`${sql.param([...new Set(values)])}::text[]`;
}
