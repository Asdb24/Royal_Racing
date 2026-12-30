import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { orderItems, orders, seats } from './booking';
import { addOnKindEnum, currencyEnum, ticketStatusEnum } from './enums';
import { users } from './identity';
import { raceDays } from './race-days';

export const tickets = pgTable(
  'tickets',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    code: text().notNull().unique(),
    orderId: integer()
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    orderItemId: integer()
      .notNull()
      .references(() => orderItems.id, { onDelete: 'restrict' }),
    raceDayId: integer()
      .notNull()
      .references(() => raceDays.id, { onDelete: 'restrict' }),
    seatId: integer()
      .notNull()
      .references(() => seats.id, { onDelete: 'restrict' }),
    holderId: text().references(() => users.id, { onDelete: 'set null' }),
    status: ticketStatusEnum().notNull().default('valid'),
    qrVersion: integer().notNull().default(1),
    usedAt: timestamp({ withTimezone: true }),
    cancelledAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'tickets_order_item_day_seat_fk',
      columns: [table.orderItemId, table.raceDayId, table.seatId],
      foreignColumns: [orderItems.id, orderItems.raceDayId, orderItems.seatId],
    }).onDelete('restrict'),
    uniqueIndex('tickets_order_item_unique').on(table.orderItemId),
    uniqueIndex('tickets_active_day_seat_unique')
      .on(table.raceDayId, table.seatId)
      .where(sql`${table.status} <> 'cancelled'`),
    index('tickets_order_idx').on(table.orderId),
    index('tickets_holder_idx').on(table.holderId),
    index('tickets_race_day_status_idx').on(table.raceDayId, table.status),
    check(
      'tickets_code_format',
      sql`${table.code} ~ '^T[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{11}$'`,
    ),
    check('tickets_qr_version_positive', sql`${table.qrVersion} >= 1`),
    check(
      'tickets_cancelled_at_consistency',
      sql`(${table.status} = 'cancelled' AND ${table.cancelledAt} IS NOT NULL) OR (${table.status} <> 'cancelled' AND ${table.cancelledAt} IS NULL)`,
    ),
  ],
);

export const addOns = pgTable(
  'add_ons',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    kind: addOnKindEnum().notNull(),
    nameEn: text().notNull(),
    nameJa: text().notNull(),
    nameVi: text().notNull(),
  },
  (table) => [
    check(
      'add_ons_names_non_empty',
      sql`btrim(${table.nameEn}) <> '' AND btrim(${table.nameJa}) <> '' AND btrim(${table.nameVi}) <> ''`,
    ),
  ],
);

export const raceDayAddOns = pgTable(
  'race_day_add_ons',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    raceDayId: integer()
      .notNull()
      .references(() => raceDays.id, { onDelete: 'restrict' }),
    addOnId: integer()
      .notNull()
      .references(() => addOns.id, { onDelete: 'restrict' }),
    priceMinor: integer().notNull(),
    currency: currencyEnum().notNull(),
    capacity: integer().notNull(),
  },
  (table) => [
    unique('race_day_add_ons_id_currency_unique').on(table.id, table.currency),
    uniqueIndex('race_day_add_ons_day_addon_unique').on(table.raceDayId, table.addOnId),
    index('race_day_add_ons_day_idx').on(table.raceDayId),
    check('race_day_add_ons_price_positive', sql`${table.priceMinor} > 0`),
    check('race_day_add_ons_capacity_non_negative', sql`${table.capacity} >= 0`),
  ],
);

export const orderAddOns = pgTable(
  'order_add_ons',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    orderId: integer().notNull(),
    raceDayAddOnId: integer().notNull(),
    quantity: integer().notNull(),
    unitMinor: integer().notNull(),
    currency: currencyEnum().notNull(),
    cancelledAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    foreignKey({
      columns: [table.orderId, table.currency],
      foreignColumns: [orders.id, orders.currency],
      name: 'order_add_ons_order_currency_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.raceDayAddOnId, table.currency],
      foreignColumns: [raceDayAddOns.id, raceDayAddOns.currency],
      name: 'order_add_ons_race_day_add_on_currency_fk',
    }).onDelete('restrict'),
    uniqueIndex('order_add_ons_order_addon_unique').on(table.orderId, table.raceDayAddOnId),
    index('order_add_ons_addon_idx').on(table.raceDayAddOnId),
    check('order_add_ons_quantity_positive', sql`${table.quantity} > 0`),
    check('order_add_ons_unit_positive', sql`${table.unitMinor} > 0`),
  ],
);
