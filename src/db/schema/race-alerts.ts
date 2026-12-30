import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { users } from './identity';
import { raceDays, raceSeries } from './race-days';

export const raceAlerts = pgTable(
  'race_alerts',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    raceDayId: integer().references(() => raceDays.id, { onDelete: 'cascade' }),
    raceSeriesId: integer().references(() => raceSeries.id, { onDelete: 'cascade' }),
    notifyOnSale: boolean().notNull().default(true),
    notifyDateConfirmed: boolean().notNull().default(true),
    notifyTimeChanged: boolean().notNull().default(true),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('race_alerts_user_day_unique')
      .on(table.userId, table.raceDayId)
      .where(sql`${table.raceDayId} IS NOT NULL`),
    uniqueIndex('race_alerts_user_series_unique')
      .on(table.userId, table.raceSeriesId)
      .where(sql`${table.raceSeriesId} IS NOT NULL`),
    index('race_alerts_user_idx').on(table.userId, table.createdAt.desc()),
    index('race_alerts_day_id_idx')
      .on(table.raceDayId, table.id)
      .where(sql`${table.raceDayId} IS NOT NULL`),
    index('race_alerts_series_id_idx')
      .on(table.raceSeriesId, table.id)
      .where(sql`${table.raceSeriesId} IS NOT NULL`),
    check(
      'race_alerts_target_xor',
      sql`((${table.raceDayId} IS NOT NULL)::int + (${table.raceSeriesId} IS NOT NULL)::int) = 1`,
    ),
    check(
      'race_alerts_any_flag',
      sql`${table.notifyOnSale} OR ${table.notifyDateConfirmed} OR ${table.notifyTimeChanged}`,
    ),
  ],
);
