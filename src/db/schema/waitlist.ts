import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { orders } from './booking';
import { currencyEnum, waitlistStatusEnum } from './enums';
import { users } from './identity';
import { raceDays } from './race-days';
import { stands, venues } from './venues';

export const waitlistEntries = pgTable(
  'waitlist_entries',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    raceDayId: integer().notNull(),
    standId: integer().notNull(),
    venueId: integer().notNull(),
    userId: text().references(() => users.id, { onDelete: 'set null' }),
    quantity: integer().notNull(),
    status: waitlistStatusEnum().notNull().default('waiting'),
    offeredPriceMinor: integer(),
    currency: currencyEnum().notNull(),
    offerExpiresAt: timestamp({ withTimezone: true }),
    orderId: integer().references(() => orders.id, { onDelete: 'set null' }),
    isDemo: boolean().notNull().default(false),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: 'waitlist_entries_race_day_venue_fk',
      columns: [table.raceDayId, table.venueId],
      foreignColumns: [raceDays.id, raceDays.venueId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'waitlist_entries_stand_venue_fk',
      columns: [table.standId, table.venueId],
      foreignColumns: [stands.id, stands.venueId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'waitlist_entries_venue_currency_fk',
      columns: [table.venueId, table.currency],
      foreignColumns: [venues.id, venues.currency],
    }).onDelete('restrict'),
    uniqueIndex('waitlist_user_day_stand_active_unique')
      .on(table.userId, table.raceDayId, table.standId)
      .where(sql`${table.status} IN ('waiting', 'offered') AND ${table.userId} IS NOT NULL`),
    index('waitlist_entries_queue_idx')
      .on(table.raceDayId, table.standId, table.id)
      .where(sql`${table.status} = 'waiting'`),
    index('waitlist_entries_offer_expiry_idx')
      .on(table.status, table.offerExpiresAt)
      .where(sql`${table.status} = 'offered'`),
    index('waitlist_entries_order_idx')
      .on(table.orderId)
      .where(sql`${table.orderId} IS NOT NULL`),
    index('waitlist_entries_user_idx')
      .on(table.userId, table.createdAt.desc())
      .where(sql`${table.userId} IS NOT NULL`),
    index('waitlist_entries_is_demo_idx')
      .on(table.isDemo)
      .where(sql`${table.isDemo} = true`),
    check('waitlist_entries_qty_range', sql`${table.quantity} BETWEEN 1 AND 20`),
    check(
      'waitlist_entries_price_positive',
      sql`${table.offeredPriceMinor} IS NULL OR ${table.offeredPriceMinor} > 0`,
    ),
    check(
      'waitlist_entries_state_consistency',
      sql`(
        (${table.status} = 'waiting' AND ${table.offeredPriceMinor} IS NULL AND ${table.offerExpiresAt} IS NULL AND ${table.orderId} IS NULL AND ${table.resolvedAt} IS NULL)
        OR (${table.status} = 'offered' AND ${table.offeredPriceMinor} IS NOT NULL AND ${table.offerExpiresAt} IS NOT NULL AND ${table.orderId} IS NULL AND ${table.resolvedAt} IS NULL AND ${table.userId} IS NOT NULL)
        OR (${table.status} = 'claimed' AND ${table.offeredPriceMinor} IS NOT NULL AND ${table.offerExpiresAt} IS NOT NULL AND ${table.orderId} IS NOT NULL AND ${table.resolvedAt} IS NOT NULL)
        OR (${table.status} IN ('expired', 'cancelled', 'skipped_limit') AND ${table.resolvedAt} IS NOT NULL)
      )`,
    ),
  ],
);
