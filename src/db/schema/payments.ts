import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { orders } from './booking';
import {
  currencyEnum,
  paymentGatewayEnum,
  paymentStatusEnum,
  refundReasonEnum,
  refundStatusEnum,
} from './enums';

export const payments = pgTable(
  'payments',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    orderId: integer()
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    gateway: paymentGatewayEnum().notNull(),
    gatewayRef: text().notNull(),
    chargeRef: text(),
    amountMinor: integer().notNull(),
    currency: currencyEnum().notNull(),
    status: paymentStatusEnum().notNull().default('open'),
    cardBrand: text(),
    cardLast4: text(),
    paidAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('payments_gateway_ref_unique').on(table.gateway, table.gatewayRef),
    uniqueIndex('payments_order_open_unique')
      .on(table.orderId)
      .where(sql`${table.status} = 'open'`),
    index('payments_order_idx').on(table.orderId),
    check('payments_gateway_ref_non_empty', sql`btrim(${table.gatewayRef}) <> ''`),
    check('payments_amount_positive', sql`${table.amountMinor} > 0`),
    check(
      'payments_card_last4_format',
      sql`${table.cardLast4} IS NULL OR ${table.cardLast4} ~ '^[0-9]{4}$'`,
    ),
    check(
      'payments_succeeded_requires_paid_at',
      sql`${table.status} <> 'succeeded' OR ${table.paidAt} IS NOT NULL`,
    ),
  ],
);

export const paymentEvents = pgTable(
  'payment_events',
  {
    gateway: paymentGatewayEnum().notNull(),
    eventId: text().notNull(),
    type: text().notNull(),
    receivedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.gateway, table.eventId] }),
    check('payment_events_event_id_non_empty', sql`btrim(${table.eventId}) <> ''`),
    check('payment_events_type_non_empty', sql`btrim(${table.type}) <> ''`),
  ],
);

export const refunds = pgTable(
  'refunds',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    paymentId: integer()
      .notNull()
      .references(() => payments.id, { onDelete: 'restrict' }),
    orderId: integer()
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    amountMinor: integer().notNull(),
    reason: refundReasonEnum().notNull(),
    note: text(),
    key: text().notNull().unique(),
    status: refundStatusEnum().notNull().default('queued'),
    attempt: integer().notNull().default(1),
    keyVersion: integer().notNull().default(1),
    dispatchCount: integer().notNull().default(0),
    failureConfirmed: boolean().notNull().default(false),
    gatewayRef: text(),
    previousGatewayRefs: text().array().notNull().default(sql`'{}'::text[]`),
    succeededAt: timestamp({ withTimezone: true }),
    lastFailedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('refunds_payment_idx').on(table.paymentId),
    index('refunds_order_idx').on(table.orderId),
    index('refunds_status_idx').on(table.status),
    index('refunds_gateway_ref_idx').on(table.gatewayRef),
    index('refunds_previous_gateway_refs_gin_idx').using('gin', table.previousGatewayRefs),
    check('refunds_amount_positive', sql`${table.amountMinor} > 0`),
    check('refunds_key_non_empty', sql`btrim(${table.key}) <> ''`),
    check('refunds_attempt_positive', sql`${table.attempt} >= 1`),
    check('refunds_key_version_positive', sql`${table.keyVersion} >= 1`),
    check('refunds_dispatch_count_non_negative', sql`${table.dispatchCount} >= 0`),
  ],
);
