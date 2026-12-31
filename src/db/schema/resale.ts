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
import { orders, seats } from './booking';
import { currencyEnum, resaleListingStatusEnum } from './enums';
import { users } from './identity';
import { raceDays } from './race-days';
import { tickets } from './tickets';
import { stands } from './venues';

export const resaleListings = pgTable(
  'resale_listings',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    ticketId: integer()
      .notNull()
      .references(() => tickets.id, { onDelete: 'restrict' }),
    raceDayId: integer()
      .notNull()
      .references(() => raceDays.id, { onDelete: 'restrict' }),
    standId: integer()
      .notNull()
      .references(() => stands.id, { onDelete: 'restrict' }),
    seatId: integer()
      .notNull()
      .references(() => seats.id, { onDelete: 'restrict' }),
    sellerOrderId: integer()
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    sellerUserId: text().references(() => users.id, { onDelete: 'set null' }),
    originalPriceMinor: integer().notNull(),
    askPriceMinor: integer().notNull(),
    currency: currencyEnum().notNull(),
    status: resaleListingStatusEnum().notNull().default('listed'),
    heldByOrderId: integer().references(() => orders.id, { onDelete: 'restrict' }),
    holdExpiresAt: timestamp({ withTimezone: true }),
    soldToOrderId: integer().references(() => orders.id, { onDelete: 'restrict' }),
    isDemo: boolean().notNull().default(false),
    listedAt: timestamp({ withTimezone: true, precision: 3 }).notNull().defaultNow(),
    soldAt: timestamp({ withTimezone: true }),
    resolvedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    uniqueIndex('resale_listings_ticket_active_unique')
      .on(table.ticketId)
      .where(sql`${table.status} IN ('listed', 'held')`),
    uniqueIndex('resale_listings_held_order_unique')
      .on(table.heldByOrderId)
      .where(sql`${table.heldByOrderId} IS NOT NULL AND ${table.status} = 'held'`),
    index('resale_listings_public_browse_idx')
      .on(table.isDemo, table.currency.asc(), table.askPriceMinor.asc(), table.id.asc())
      .where(sql`${table.status} = 'listed'`),
    index('resale_listings_public_day_stand_idx')
      .on(table.isDemo, table.raceDayId, table.standId, table.currency.asc(), table.askPriceMinor.asc(), table.id.asc())
      .where(sql`${table.status} = 'listed'`),
    index('resale_listings_public_recent_idx')
      .on(table.isDemo, table.listedAt.desc().nullsFirst(), table.id.desc().nullsFirst())
      .where(sql`${table.status} = 'listed'`),
    index('resale_listings_public_recent_currency_idx')
      .on(table.isDemo, table.currency, table.listedAt.desc().nullsFirst(), table.id.desc().nullsFirst())
      .where(sql`${table.status} = 'listed'`),
    index('resale_listings_seller_user_idx').on(
      table.sellerUserId,
      table.listedAt.desc(),
      table.id.desc(),
    ),
    index('resale_listings_seller_order_idx').on(table.sellerOrderId),
    index('resale_listings_held_expiry_idx')
      .on(table.holdExpiresAt)
      .where(sql`${table.status} = 'held'`),
    index('resale_listings_sold_to_order_idx')
      .on(table.soldToOrderId)
      .where(sql`${table.soldToOrderId} IS NOT NULL`),
    index('resale_listings_is_demo_idx')
      .on(table.isDemo)
      .where(sql`${table.isDemo} = true`),
    check(
      'resale_listings_price_cap',
      sql`${table.askPriceMinor} > 0 AND ${table.askPriceMinor} <= ${table.originalPriceMinor}`,
    ),
    check(
      'resale_listings_held_consistency',
      sql`(${table.status} = 'held' AND ${table.heldByOrderId} IS NOT NULL AND ${table.holdExpiresAt} IS NOT NULL) OR (${table.status} <> 'held' AND ${table.heldByOrderId} IS NULL AND ${table.holdExpiresAt} IS NULL)`,
    ),
    check(
      'resale_listings_sold_consistency',
      sql`(${table.status} = 'sold' AND ${table.soldToOrderId} IS NOT NULL AND ${table.soldAt} IS NOT NULL) OR (${table.status} <> 'sold' AND ${table.soldToOrderId} IS NULL AND ${table.soldAt} IS NULL)`,
    ),
    check(
      'resale_listings_resolved_consistency',
      sql`(${table.status} IN ('listed', 'held') AND ${table.resolvedAt} IS NULL) OR (${table.status} NOT IN ('listed', 'held') AND ${table.resolvedAt} IS NOT NULL)`,
    ),
    check(
      'resale_listings_orders_distinct',
      sql`(${table.heldByOrderId} IS NULL OR ${table.heldByOrderId} <> ${table.sellerOrderId}) AND (${table.soldToOrderId} IS NULL OR ${table.soldToOrderId} <> ${table.sellerOrderId})`,
    ),
  ],
);
