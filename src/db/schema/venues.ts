import { sql, type SQL } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import {
  countryEnum,
  currencyEnum,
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
    currency: currencyEnum()
      .generatedAlwaysAs(
        (): SQL => sql`CASE WHEN country = 'US' THEN 'USD'::currency ELSE 'JPY'::currency END`,
      )
      .notNull(),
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
    version: integer().notNull().default(1),
    editedByAdminAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    unique('venues_id_currency_unique').on(table.id, table.currency),
    index('venues_country_idx').on(table.country),
    check('venues_source_url_http', sql`${table.sourceUrl} ~ '^https?://[^/\\s]+\\S*$'`),
    check('venues_lat_range', sql`${table.lat} >= -90 AND ${table.lat} <= 90`),
    check('venues_lng_range', sql`${table.lng} >= -180 AND ${table.lng} <= 180`),
    check(
      'venues_surface_non_empty',
      sql`array_ndims(${table.surface}) = 1 AND array_lower(${table.surface}, 1) = 1 AND array_position(${table.surface}, NULL) IS NULL AND cardinality(${table.surface}) BETWEEN 1 AND 3 AND (cardinality(${table.surface}) < 2 OR ${table.surface}[1] <> ${table.surface}[2]) AND (cardinality(${table.surface}) < 3 OR (${table.surface}[1] <> ${table.surface}[3] AND ${table.surface}[2] <> ${table.surface}[3]))`,
    ),
    check(
      'venues_text_non_empty',
      sql`btrim(${table.slug}) <> '' AND btrim(${table.nameEn}) <> '' AND (${table.nameJa} IS NULL OR btrim(${table.nameJa}) <> '') AND btrim(${table.region}) <> '' AND btrim(${table.timezone}) <> ''`,
    ),
    check(
      'venues_disciplines_valid',
      sql`array_ndims(${table.disciplines}) = 1 AND cardinality(${table.disciplines}) > 0 AND array_position(${table.disciplines}, NULL) IS NULL AND cardinality(${table.disciplines}) <= 3 AND (cardinality(${table.disciplines}) < 2 OR ${table.disciplines}[1] <> ${table.disciplines}[2]) AND (cardinality(${table.disciplines}) < 3 OR (${table.disciplines}[1] <> ${table.disciplines}[3] AND ${table.disciplines}[2] <> ${table.disciplines}[3]))`,
    ),
    check(
      'venues_circumference_positive',
      sql`${table.circumferenceM} IS NULL OR ${table.circumferenceM} > 0`,
    ),
    check('venues_version_positive', sql`${table.version} >= 1`),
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
    unique('stands_id_venue_unique').on(table.id, table.venueId),
    uniqueIndex('stands_venue_code_unique').on(table.venueId, table.code),
    check('stands_capacity_positive', sql`${table.capacity} > 0`),
    check('stands_track_view_non_empty', sql`btrim(${table.trackView}) <> ''`),
  ],
);
