import { sql } from 'drizzle-orm';
import { boolean, check, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

export const imports = pgTable(
  'imports',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    startedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    file: text().notNull(),
    added: integer().notNull(),
    changed: integer().notNull(),
    missing: integer().notNull(),
    ok: boolean().notNull(),
  },
  (table) => [
    check(
      'imports_counts_non_negative',
      sql`${table.added} >= 0 AND ${table.changed} >= 0 AND ${table.missing} >= 0`,
    ),
    check('imports_file_non_empty', sql`btrim(${table.file}) <> ''`),
  ],
);
