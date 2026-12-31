import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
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
  dateRuleEnum,
  dateStatusEnum,
  disciplineEnum,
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
    featuredRank: integer(),
    dateRule: dateRuleEnum(),
    anchorSeriesId: integer().references((): AnyPgColumn => raceSeries.id, { onDelete: 'restrict' }),
    sourceUrl: text(),
  },
  (table) => [
    uniqueIndex('race_series_featured_rank_unique')
      .on(table.featuredRank)
      .where(sql`${table.featuredRank} IS NOT NULL`),
    index('race_series_anchor_idx').on(table.anchorSeriesId),
    check(
      'race_series_featured_rank_positive',
      sql`${table.featuredRank} IS NULL OR ${table.featuredRank} > 0`,
    ),
    check(
      'race_series_anchor_not_self',
      sql`${table.anchorSeriesId} IS NULL OR ${table.anchorSeriesId} <> ${table.id}`,
    ),
    check(
      'race_series_date_rule_anchor_consistent',
      sql`CASE WHEN ${table.dateRule} = 'offset-from-anchor' THEN ${table.anchorSeriesId} IS NOT NULL ELSE ${table.anchorSeriesId} IS NULL END`,
    ),
    check(
      'race_series_source_url_http',
      sql`${table.sourceUrl} IS NULL OR ${table.sourceUrl} ~ '^https?://'`,
    ),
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
    gateOpen: boolean().notNull().default(false),
    version: integer().notNull().default(1),
    editedByAdminAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    unique('race_days_id_venue_unique').on(table.id, table.venueId),
    uniqueIndex('race_days_venue_date_unique').on(table.venueId, table.onDate),
    index('race_days_on_date_idx').on(table.onDate),
    index('race_days_venue_idx').on(table.venueId),
    index('race_days_status_on_date_idx').on(table.status, table.onDate),
    index('race_days_gate_open_idx')
      .on(table.gateOpen, table.onDate)
      .where(sql`${table.gateOpen} = true`),
    check('race_days_slug_non_empty', sql`btrim(${table.slug}) <> ''`),
    check(
      'race_days_refund_policy_valid',
      sql`jsonb_typeof(${table.refundPolicy}) = 'object' AND jsonb_typeof(${table.refundPolicy}->'fullBeforeHours') = 'number' AND jsonb_typeof(${table.refundPolicy}->'partialBeforeHours') = 'number' AND jsonb_typeof(${table.refundPolicy}->'partialBps') = 'number' AND (${table.refundPolicy}->>'fullBeforeHours')::numeric >= (${table.refundPolicy}->>'partialBeforeHours')::numeric AND (${table.refundPolicy}->>'partialBeforeHours')::numeric >= 0 AND (${table.refundPolicy}->>'partialBps')::numeric BETWEEN 0 AND 10000`,
    ),
    check('race_days_version_positive', sql`${table.version} >= 1`),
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
    check('races_source_url_http', sql`${table.sourceUrl} ~ '^https?://[^/\\s]+\\S*$'`),
    check('races_distance_positive', sql`${table.distanceM} > 0`),
    check(
      'races_local_grade_non_empty',
      sql`${table.localGrade} IS NULL OR length(btrim(${table.localGrade})) > 0`,
    ),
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
