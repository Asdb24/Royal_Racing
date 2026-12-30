import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { countryEnum } from './enums';
import { horses } from './horses';

export const jockeys = pgTable(
  'jockeys',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    slug: text().notNull().unique(),
    name: text().notNull(),
    nameJa: text(),
    country: countryEnum().notNull(),
    noteEn: text().notNull(),
    noteJa: text().notNull(),
    noteVi: text().notNull(),
    sourceUrl: text().notNull(),
    version: integer().notNull().default(1),
    editedByAdminAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    check('jockeys_source_url_http', sql`${table.sourceUrl} ~ '^https?://[^/\\s]+\\S*$'`),
    check(
      'jockeys_text_non_empty',
      sql`btrim(${table.slug}) <> '' AND btrim(${table.name}) <> '' AND (${table.nameJa} IS NULL OR btrim(${table.nameJa}) <> '') AND btrim(${table.noteEn}) <> '' AND btrim(${table.noteJa}) <> '' AND btrim(${table.noteVi}) <> ''`,
    ),
    check('jockeys_version_positive', sql`${table.version} >= 1`),
  ],
);

export const horseJockeys = pgTable(
  'horse_jockeys',
  {
    horseId: integer()
      .notNull()
      .references(() => horses.id, { onDelete: 'cascade' }),
    jockeyId: integer()
      .notNull()
      .references(() => jockeys.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.horseId, table.jockeyId] }),
    index('horse_jockeys_jockey_idx').on(table.jockeyId),
  ],
);
