import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  pgTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import {
  countryEnum,
  directionEnum,
  disciplineEnum,
  organiserEnum,
  standCodeEnum,
  standKindEnum,
  venueStatusEnum,
  venueSurfaceEnum,
} from './enums';

export const venues = pgTable(
  'venues',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    slug: text().notNull().unique(),
    nameEn: text().notNull(),
    nameJa: text(),
    country: countryEnum().notNull(),
    region: text().notNull(),
    timezone: text().notNull(),
    lat: doublePrecision().notNull(),
    lng: doublePrecision().notNull(),
    surface: venueSurfaceEnum('surface').array().notNull(),
    direction: directionEnum().notNull(),
    discipline: disciplineEnum().notNull(),
    organiser: organiserEnum().notNull(),
    status: venueStatusEnum().notNull(),
    circumferenceM: integer(),
    sourceUrl: text().notNull(),
  },
  (table) => [
    index('venues_country_idx').on(table.country),
    check('venues_source_url_http', sql`${table.sourceUrl} ~ '^https?://'`),
    check('venues_surface_non_empty', sql`cardinality(${table.surface}) > 0`),
    check(
      'venues_circumference_positive',
      sql`${table.circumferenceM} IS NULL OR ${table.circumferenceM} > 0`,
    ),
  ],
);

export const stands = pgTable(
  'stands',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    venueId: integer()
      .notNull()
      .references(() => venues.id, { onDelete: 'restrict' }),
    code: standCodeEnum().notNull(),
    kind: standKindEnum().notNull(),
    capacity: integer().notNull(),
    covered: boolean().notNull().default(false),
    trackView: text().notNull(),
  },
  (table) => [
    uniqueIndex('stands_venue_code_unique').on(table.venueId, table.code),
    check('stands_capacity_positive', sql`${table.capacity} > 0`),
  ],
);
