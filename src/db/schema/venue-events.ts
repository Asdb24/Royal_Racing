import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { eventKindEnum } from './enums';
import { horses } from './horses';
import { venues } from './venues';

export const venueEvents = pgTable(
  'venue_events',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    venueId: integer()
      .notNull()
      .references(() => venues.id, { onDelete: 'cascade' }),
    year: integer().notNull(),
    onDate: date(),
    kind: eventKindEnum().notNull(),
    titleEn: text().notNull(),
    titleJa: text().notNull(),
    titleVi: text().notNull(),
    summaryEn: text().notNull(),
    summaryJa: text().notNull(),
    summaryVi: text().notNull(),
    bodyEn: text().notNull(),
    bodyJa: text().notNull(),
    bodyVi: text().notNull(),
    featured: boolean().notNull().default(false),
    sourceUrl: text().notNull(),
    version: integer().notNull().default(1),
    editedByAdminAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    uniqueIndex('venue_events_venue_year_title_unique').on(
      table.venueId,
      table.year,
      table.titleEn,
    ),
    index('venue_events_venue_year_idx').on(table.venueId, table.year),
    check('venue_events_source_url_http', sql`${table.sourceUrl} ~ '^https?://[^/\\s]+\\S*$'`),
    check('venue_events_year_range', sql`${table.year} BETWEEN 1700 AND 2100`),
    check(
      'venue_events_date_year_match',
      sql`${table.onDate} IS NULL OR extract(year FROM ${table.onDate})::int = ${table.year}`,
    ),
    check(
      'venue_events_text_non_empty',
      sql`btrim(${table.titleEn}) <> '' AND btrim(${table.titleJa}) <> '' AND btrim(${table.titleVi}) <> '' AND btrim(${table.summaryEn}) <> '' AND btrim(${table.summaryJa}) <> '' AND btrim(${table.summaryVi}) <> '' AND btrim(${table.bodyEn}) <> '' AND btrim(${table.bodyJa}) <> '' AND btrim(${table.bodyVi}) <> ''`,
    ),
    check('venue_events_version_positive', sql`${table.version} >= 1`),
  ],
);

export const venueEventHorses = pgTable(
  'venue_event_horses',
  {
    eventId: integer()
      .notNull()
      .references(() => venueEvents.id, { onDelete: 'cascade' }),
    horseId: integer()
      .notNull()
      .references(() => horses.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.eventId, table.horseId] }),
    index('venue_event_horses_horse_idx').on(table.horseId),
  ],
);
