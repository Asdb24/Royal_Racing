import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { countryEnum, horseSexEnum, silkPatternEnum } from './enums';

export const horses = pgTable(
  'horses',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    slug: text().notNull().unique(),
    name: text().notNull(),
    nameJa: text(),
    country: countryEnum().notNull(),
    foaledYear: integer().notNull(),
    sex: horseSexEnum().notNull(),
    starts: integer().notNull(),
    wins: integer().notNull(),
    recordAsOf: date(),
    active: boolean().notNull(),
    legend: boolean().notNull(),
    silkPattern: silkPatternEnum().notNull(),
    silkColorA: text().notNull(),
    silkColorB: text().notNull(),
    sourceUrl: text().notNull(),
    version: integer().notNull().default(1),
    editedByAdminAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    check('horses_source_url_http', sql`${table.sourceUrl} ~ '^https?://[^/\\s]+\\S*$'`),
    check('horses_foaled_year_range', sql`${table.foaledYear} BETWEEN 1700 AND 2100`),
    check(
      'horses_text_non_empty',
      sql`btrim(${table.slug}) <> '' AND btrim(${table.name}) <> '' AND (${table.nameJa} IS NULL OR btrim(${table.nameJa}) <> '')`,
    ),
    check(
      'horses_silk_colors_hex',
      sql`${table.silkColorA} ~ '^#[0-9A-Fa-f]{6}$' AND ${table.silkColorB} ~ '^#[0-9A-Fa-f]{6}$'`,
    ),
    check(
      'horses_record_valid',
      sql`${table.starts} >= 0 AND ${table.wins} >= 0 AND ${table.wins} <= ${table.starts}`,
    ),
    check(
      'horses_record_as_of_active',
      sql`NOT ${table.active} OR ${table.recordAsOf} IS NOT NULL`,
    ),
    check('horses_version_positive', sql`${table.version} >= 1`),
  ],
);

export const horseTitles = pgTable(
  'horse_titles',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    horseId: integer()
      .notNull()
      .references(() => horses.id, { onDelete: 'cascade' }),
    titleEn: text().notNull(),
    titleJa: text().notNull(),
    titleVi: text().notNull(),
    year: integer().notNull(),
  },
  (table) => [
    uniqueIndex('horse_titles_horse_title_year_unique').on(
      table.horseId,
      table.titleEn,
      table.year,
    ),
    index('horse_titles_horse_idx').on(table.horseId),
    check(
      'horse_titles_text_non_empty',
      sql`btrim(${table.titleEn}) <> '' AND btrim(${table.titleJa}) <> '' AND btrim(${table.titleVi}) <> ''`,
    ),
  ],
);
