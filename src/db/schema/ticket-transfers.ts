import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { ticketTransferStatusEnum } from './enums';
import { users } from './identity';
import { tickets } from './tickets';

export const ticketTransfers = pgTable(
  'ticket_transfers',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    ticketId: integer()
      .notNull()
      .references(() => tickets.id, { onDelete: 'restrict' }),
    fromUserId: text().references(() => users.id, { onDelete: 'set null' }),
    toEmail: text().notNull(),
    toUserId: text().references(() => users.id, { onDelete: 'set null' }),
    tokenHash: text().notNull().unique(),
    status: ticketTransferStatusEnum().notNull().default('pending'),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    uniqueIndex('ticket_transfers_ticket_pending_unique')
      .on(table.ticketId)
      .where(sql`${table.status} = 'pending'`),
    index('ticket_transfers_from_user_created_idx').on(table.fromUserId, table.createdAt),
    index('ticket_transfers_to_email_status_idx').on(table.toEmail, table.status),
    index('ticket_transfers_status_expires_idx')
      .on(table.status, table.expiresAt)
      .where(sql`${table.status} = 'pending'`),
    index('ticket_transfers_ticket_status_idx').on(table.ticketId, table.status),
    check(
      'ticket_transfers_resolved_consistency',
      sql`(${table.status} = 'pending' AND ${table.resolvedAt} IS NULL) OR (${table.status} <> 'pending' AND ${table.resolvedAt} IS NOT NULL)`,
    ),
    check(
      'ticket_transfers_to_user_required',
      sql`${table.status} <> 'accepted' OR ${table.toUserId} IS NOT NULL`,
    ),
    check(
      'ticket_transfers_to_email_normalized',
      sql`${table.toEmail} = lower(btrim(${table.toEmail})) AND ${table.toEmail} ~ '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$'`,
    ),
    check(
      'ticket_transfers_expires_after_created',
      sql`${table.expiresAt} > ${table.createdAt}`,
    ),
    check(
      'ticket_transfers_token_hash_format',
      sql`${table.tokenHash} ~ '^[a-f0-9]{64}$'`,
    ),
    check(
      'ticket_transfers_no_self_transfer',
      sql`${table.fromUserId} IS NULL OR ${table.toUserId} IS NULL OR ${table.fromUserId} <> ${table.toUserId}`,
    ),
  ],
);
