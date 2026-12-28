import { sql, type SQL } from 'drizzle-orm';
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
    disciplines: disciplineEnum('disciplines').array().notNull(),
    discipline: disciplineEnum('discipline')
      .notNull()
      .generatedAlwaysAs((): SQL => sql`"disciplines"[1]`),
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
      'venues_disciplines_valid',
      sql`cardinality(${table.disciplines}) > 0 AND array_position(${table.disciplines}, NULL) IS NULL AND cardinality(${table.disciplines}) <= 3 AND (cardinality(${table.disciplines}) < 2 OR ${table.disciplines}[1] <> ${table.disciplines}[2]) AND (cardinality(${table.disciplines}) < 3 OR (${table.disciplines}[1] <> ${table.disciplines}[3] AND ${table.disciplines}[2] <> ${table.disciplines}[3]))`,
    ),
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
      .references(() => venues.id, { onDelete: 'cascade' }),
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
