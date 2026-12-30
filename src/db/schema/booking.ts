import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import {
  currencyEnum,
  localeEnum,
  orderStatusEnum,
  seatClaimStateEnum,
  seatTypeEnum,
} from './enums';
import { users } from './identity';
import { raceDays } from './race-days';
import { stands } from './venues';

export const seats = pgTable(
  'seats',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    standId: integer()
      .notNull()
      .references(() => stands.id, { onDelete: 'restrict' }),
    block: integer().notNull(),
    row: text().notNull(),
    number: integer().notNull(),
    type: seatTypeEnum().notNull().default('standard'),
  },
  (table) => [
    uniqueIndex('seats_stand_row_number_unique').on(table.standId, table.row, table.number),
    index('seats_stand_idx').on(table.standId),
    check('seats_block_valid', sql`${table.block} IN (1, 2, 3, 4)`),
    check('seats_number_positive', sql`${table.number} > 0`),
  ],
);

export interface OrderBilling {
  companyName?: string;
  address?: string;
  taxId?: string;
}

export const orders = pgTable(
  'orders',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    code: text().notNull().unique(),
    userId: text().references(() => users.id, { onDelete: 'set null' }),
    raceDayId: integer()
      .notNull()
      .references(() => raceDays.id, { onDelete: 'restrict' }),
    status: orderStatusEnum().notNull(),
    currency: currencyEnum().notNull(),
    totalMinor: integer().notNull(),
    addOnsMinor: integer().notNull().default(0),
    taxRateBps: integer().notNull().default(600),
    billing: jsonb().$type<OrderBilling | null>(),
    locale: localeEnum().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    extensions: integer().notNull().default(0),
    isDemo: boolean().notNull().default(false),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('orders_id_currency_unique').on(table.id, table.currency),
    uniqueIndex('orders_user_pending_unique')
      .on(table.userId)
      .where(sql`${table.status} = 'pending'`),
    index('orders_is_demo_idx')
      .on(table.isDemo)
      .where(sql`${table.isDemo} = true`),
    index('orders_user_created_idx').on(table.userId, table.createdAt),
    index('orders_race_day_idx').on(table.raceDayId),
    index('orders_race_day_status_idx').on(table.raceDayId, table.status),
    index('orders_pending_expires_idx')
      .on(table.expiresAt, table.id)
      .where(sql`${table.status} = 'pending'`),
    index('orders_created_id_idx').on(table.createdAt, table.id),
    index('orders_status_created_id_idx').on(table.status, table.createdAt, table.id),
    index('orders_race_day_created_id_idx').on(table.raceDayId, table.createdAt, table.id),
    check(
      'orders_code_format',
      sql`${table.code} ~ '^RR[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$'`,
    ),
    check('orders_pending_requires_user', sql`${table.status} <> 'pending' OR ${table.userId} IS NOT NULL`),
    check('orders_total_non_negative', sql`${table.totalMinor} >= 0`),
    check('orders_add_ons_non_negative', sql`${table.addOnsMinor} >= 0`),
    check('orders_total_covers_add_ons', sql`${table.totalMinor} >= ${table.addOnsMinor}`),
    check('orders_tax_rate_range', sql`${table.taxRateBps} BETWEEN 0 AND 100000`),
    check('orders_extensions_non_negative', sql`${table.extensions} >= 0`),
  ],
);

export const orderItems = pgTable(
  'order_items',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    orderId: integer()
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    seatId: integer()
      .notNull()
      .references(() => seats.id, { onDelete: 'restrict' }),
    standId: integer()
      .notNull()
      .references(() => stands.id, { onDelete: 'restrict' }),
    priceMinor: integer().notNull(),
    currency: currencyEnum().notNull(),
  },
  (table) => [
    uniqueIndex('order_items_order_seat_unique').on(table.orderId, table.seatId),
    index('order_items_seat_idx').on(table.seatId),
    index('order_items_stand_idx').on(table.standId),
    check('order_items_price_positive', sql`${table.priceMinor} > 0`),
  ],
);

export const seatClaims = pgTable(
  'seat_claims',
  {
    raceDayId: integer()
      .notNull()
      .references(() => raceDays.id, { onDelete: 'restrict' }),
    seatId: integer()
      .notNull()
      .references(() => seats.id, { onDelete: 'restrict' }),
    userId: text().references(() => users.id, { onDelete: 'set null' }),
    orderId: integer()
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    state: seatClaimStateEnum().notNull(),
    expiresAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.raceDayId, table.seatId] }),
    index('seat_claims_order_idx').on(table.orderId),
    index('seat_claims_user_day_idx').on(table.userId, table.raceDayId),
    check(
      'seat_claims_held_expiry_consistency',
      sql`(${table.state} = 'held' AND ${table.expiresAt} IS NOT NULL) OR (${table.state} = 'sold' AND ${table.expiresAt} IS NULL)`,
    ),
    check(
      'seat_claims_held_requires_user',
      sql`${table.state} <> 'held' OR ${table.userId} IS NOT NULL`,
    ),
  ],
);

export const settings = pgTable(
  'settings',
  {
    key: text().primaryKey(),
    value: jsonb().notNull(),
    version: integer().notNull().default(1),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check('settings_version_positive', sql`${table.version} >= 1`)],
);
