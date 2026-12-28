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
  },
  (table) => [
    uniqueIndex('venue_events_venue_year_title_unique').on(
      table.venueId,
      table.year,
      table.titleEn,
    ),
    index('venue_events_venue_year_idx').on(table.venueId, table.year),
    check('venue_events_source_url_http', sql`${table.sourceUrl} ~ '^https?://'`),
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
