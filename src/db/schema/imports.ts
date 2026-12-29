import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import { users } from './identity';

export interface ImportPreviewSummary {
  file: string;
  added: number;
  changed: number;
  unchanged: number;
  missing: string[];
  totalRows: number;
}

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

export const importPreviews = pgTable(
  'import_previews',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    token: text().notNull().unique(),
    actorId: text()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    datasetType: text().notNull(),
    season: integer(),
    fileName: text().notNull(),
    originalFilename: text().notNull(),
    contentHash: text().notNull(),
    csvContent: text(),
    dbStateHash: text().notNull(),
    retireMissing: boolean().notNull().default(false),
    overwriteAdminEdits: boolean().notNull().default(false),
    summary: jsonb().$type<ImportPreviewSummary>().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    consumedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    index('import_previews_actor_created_idx').on(table.actorId, table.createdAt),
    index('import_previews_expires_idx').on(table.expiresAt),
    index('import_previews_consumed_idx').on(table.consumedAt),
    check('import_previews_token_non_empty', sql`btrim(${table.token}) <> ''`),
    check('import_previews_dataset_type_non_empty', sql`btrim(${table.datasetType}) <> ''`),
    check('import_previews_file_name_non_empty', sql`btrim(${table.fileName}) <> ''`),
    check('import_previews_content_hash_non_empty', sql`btrim(${table.contentHash}) <> ''`),
    check('import_previews_db_state_hash_non_empty', sql`btrim(${table.dbStateHash}) <> ''`),
    check('import_previews_expires_after_created', sql`${table.expiresAt} > ${table.createdAt}`),
  ],
);
