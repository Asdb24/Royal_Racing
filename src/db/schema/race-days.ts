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
import {
  currencyEnum,
  dateStatusEnum,
  disciplineEnum,
  gradeEnum,
  pendingGradeEnum,
  raceDayStatusEnum,
  raceSurfaceEnum,
  sourceGroupEnum,
} from './enums';
import { stands, venues } from './venues';

export const raceSeries = pgTable('race_series', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  slug: text().notNull().unique(),
  nameEn: text().notNull(),
  nameJa: text(),
});

export const raceDays = pgTable(
  'race_days',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    slug: text().notNull().unique(),
    venueId: integer()
      .notNull()
      .references(() => venues.id, { onDelete: 'cascade' }),
    onDate: date().notNull(),
    firstRaceAt: timestamp({ withTimezone: true }).notNull(),
    timeEstimated: boolean().notNull().default(true),
    status: raceDayStatusEnum().notNull().default('on_sale'),
    dateStatus: dateStatusEnum().notNull(),
  },
  (table) => [
    uniqueIndex('race_days_venue_date_unique').on(table.venueId, table.onDate),
    index('race_days_on_date_idx').on(table.onDate),
    index('race_days_venue_idx').on(table.venueId),
  ],
);

export const races = pgTable(
  'races',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    seriesId: integer()
      .notNull()
      .references(() => raceSeries.id, { onDelete: 'cascade' }),
    raceDayId: integer()
      .notNull()
      .references(() => raceDays.id, { onDelete: 'cascade' }),
    season: integer().notNull(),
    startsAt: timestamp({ withTimezone: true }),
    dateStatus: dateStatusEnum().notNull().default('confirmed'),
    grade: gradeEnum(),
    localGrade: text(),
    discipline: disciplineEnum().notNull().default('gallop'),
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
    index('races_discipline_idx').on(table.discipline),
    index('races_surface_idx').on(table.surface),
    check('races_source_url_http', sql`${table.sourceUrl} ~ '^https?://'`),
    check('races_distance_positive', sql`${table.distanceM} > 0`),
    check(
      'races_local_grade_non_empty',
      sql`${table.localGrade} IS NULL OR length(btrim(${table.localGrade})) > 0`,
    ),
  ],
);

export const raceDayStands = pgTable(
  'race_day_stands',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    raceDayId: integer()
      .notNull()
      .references(() => raceDays.id, { onDelete: 'cascade' }),
    standId: integer()
      .notNull()
      .references(() => stands.id, { onDelete: 'cascade' }),
    priceMinor: integer().notNull(),
    currency: currencyEnum().notNull(),
  },
  (table) => [
    uniqueIndex('race_day_stands_day_stand_unique').on(table.raceDayId, table.standId),
    index('race_day_stands_day_idx').on(table.raceDayId),
    check('race_day_stands_price_positive', sql`${table.priceMinor} > 0`),
  ],
);
