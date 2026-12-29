import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { InvoiceSnapshot } from '@/modules/invoicing';
import { orders } from './booking';
import { currencyEnum, invoiceKindEnum } from './enums';
import { refunds } from './payments';

export const invoiceCounters = pgTable(
  'invoice_counters',
  {
    year: integer().primaryKey(),
    last: integer().notNull(),
  },
  (table) => [
    check('invoice_counters_year_range', sql`${table.year} BETWEEN 2000 AND 9999`),
    check('invoice_counters_last_non_negative', sql`${table.last} >= 0`),
  ],
);

export const invoices = pgTable(
  'invoices',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    number: text().notNull().unique(),
    year: integer().notNull(),
    seq: integer().notNull(),
    kind: invoiceKindEnum().notNull(),
    originalId: integer().references((): AnyPgColumn => invoices.id, { onDelete: 'restrict' }),
    orderId: integer()
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    refundId: integer().references(() => refunds.id, { onDelete: 'restrict' }),
    snapshot: jsonb().$type<InvoiceSnapshot>().notNull(),
    totalMinor: integer().notNull(),
    currency: currencyEnum().notNull(),
    issuedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('invoices_year_seq_unique').on(table.year, table.seq),
    uniqueIndex('invoices_order_sale_unique')
      .on(table.orderId)
      .where(sql`${table.kind} = 'invoice'`),
    uniqueIndex('invoices_refund_unique')
      .on(table.refundId)
      .where(sql`${table.refundId} IS NOT NULL`),
    index('invoices_order_idx').on(table.orderId),
    index('invoices_original_id_idx')
      .on(table.originalId)
      .where(sql`${table.originalId} IS NOT NULL`),
    check('invoices_number_format', sql`${table.number} ~ '^RR-[0-9]{4}-[0-9]{6}$'`),
    check('invoices_year_range', sql`${table.year} BETWEEN 2000 AND 9999`),
    check('invoices_seq_positive', sql`${table.seq} >= 1`),
    check(
      'invoices_kind_refs',
      sql`(${table.kind} = 'invoice' AND ${table.originalId} IS NULL AND ${table.refundId} IS NULL AND ${table.totalMinor} >= 0) OR (${table.kind} = 'adjustment' AND ${table.originalId} IS NOT NULL AND ${table.refundId} IS NOT NULL AND ${table.totalMinor} <= 0)`,
    ),
  ],
);
