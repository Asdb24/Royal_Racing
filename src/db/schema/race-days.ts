import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { RefundPolicy } from '@/modules/tickets';
import {
  currencyEnum,
  dateStatusEnum,
  gradeEnum,
  pendingGradeEnum,
  raceDayStatusEnum,
  raceSurfaceEnum,
  sourceGroupEnum,
} from './enums';
import { stands, venues } from './venues';

export const raceSeries = pgTable(
  'race_series',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    slug: text().notNull().unique(),
    nameEn: text().notNull(),
    nameJa: text(),
  },
  (table) => [
    check(
      'race_series_text_non_empty',
      sql`btrim(${table.slug}) <> '' AND btrim(${table.nameEn}) <> '' AND (${table.nameJa} IS NULL OR btrim(${table.nameJa}) <> '')`,
    ),
  ],
);

export const raceDays = pgTable(
  'race_days',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    slug: text().notNull().unique(),
    venueId: integer()
      .notNull()
      .references(() => venues.id, { onDelete: 'restrict' }),
    onDate: date().notNull(),
    firstRaceAt: timestamp({ withTimezone: true }).notNull(),
    timeEstimated: boolean().notNull().default(true),
    status: raceDayStatusEnum().notNull().default('draft'),
    dateStatus: dateStatusEnum().notNull(),
    refundPolicy: jsonb()
      .$type<RefundPolicy>()
      .notNull()
      .default(sql`'{"fullBeforeHours":168,"partialBeforeHours":48,"partialBps":5000}'::jsonb`),
  },
  (table) => [
    unique('race_days_id_venue_unique').on(table.id, table.venueId),
    uniqueIndex('race_days_venue_date_unique').on(table.venueId, table.onDate),
    index('race_days_on_date_idx').on(table.onDate),
    index('race_days_venue_idx').on(table.venueId),
    check('race_days_slug_non_empty', sql`btrim(${table.slug}) <> ''`),
    check(
      'race_days_refund_policy_valid',
      sql`jsonb_typeof(${table.refundPolicy}) = 'object' AND jsonb_typeof(${table.refundPolicy}->'fullBeforeHours') = 'number' AND jsonb_typeof(${table.refundPolicy}->'partialBeforeHours') = 'number' AND jsonb_typeof(${table.refundPolicy}->'partialBps') = 'number' AND (${table.refundPolicy}->>'fullBeforeHours')::numeric >= (${table.refundPolicy}->>'partialBeforeHours')::numeric AND (${table.refundPolicy}->>'partialBeforeHours')::numeric >= 0 AND (${table.refundPolicy}->>'partialBps')::numeric BETWEEN 0 AND 10000`,
    ),
  ],
);

export const races = pgTable(
  'races',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    seriesId: integer()
      .notNull()
      .references(() => raceSeries.id, { onDelete: 'restrict' }),
    raceDayId: integer()
      .notNull()
      .references(() => raceDays.id, { onDelete: 'restrict' }),
    season: integer().notNull(),
    startsAt: timestamp({ withTimezone: true }),
    dateStatus: dateStatusEnum().notNull().default('confirmed'),
    grade: gradeEnum().notNull(),
    obstacle: boolean().notNull().default(false),
    distanceM: integer().notNull(),
    surface: raceSurfaceEnum().notNull(),
    pendingGrade: pendingGradeEnum(),
    sourceGroup: sourceGroupEnum().notNull(),
    sourceUrl: text().notNull(),
  },
  (table) => [
    uniqueIndex('races_series_season_unique').on(table.seriesId, table.season),
    index('races_race_day_idx').on(table.raceDayId),
    index('races_season_source_group_idx').on(table.season, table.sourceGroup),
    index('races_season_grade_idx').on(table.season, table.grade),
    index('races_surface_idx').on(table.surface),
    check('races_source_url_http', sql`${table.sourceUrl} ~ '^https?://[^/\\s]+\\S*$'`),
    check('races_distance_positive', sql`${table.distanceM} > 0`),
    check(
      'races_obstacle_surface_consistency',
      sql`${table.obstacle} = (${table.surface} = 'jump')`,
    ),
  ],
);

export const raceDayStands = pgTable(
  'race_day_stands',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    raceDayId: integer().notNull(),
    standId: integer().notNull(),
    venueId: integer().notNull(),
    priceMinor: integer().notNull(),
    currency: currencyEnum().notNull(),
  },
  (table) => [
    uniqueIndex('race_day_stands_day_stand_unique').on(table.raceDayId, table.standId),
    index('race_day_stands_day_idx').on(table.raceDayId),
    check('race_day_stands_price_positive', sql`${table.priceMinor} > 0`),
    foreignKey({
      name: 'race_day_stands_race_day_venue_fk',
      columns: [table.raceDayId, table.venueId],
      foreignColumns: [raceDays.id, raceDays.venueId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'race_day_stands_stand_venue_fk',
      columns: [table.standId, table.venueId],
      foreignColumns: [stands.id, stands.venueId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'race_day_stands_venue_currency_fk',
      columns: [table.venueId, table.currency],
      foreignColumns: [venues.id, venues.currency],
    }).onDelete('restrict'),
  ],
);
