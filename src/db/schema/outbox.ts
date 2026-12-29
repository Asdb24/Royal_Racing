import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import { outboxKindEnum } from './enums';

export const outbox = pgTable(
  'outbox',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    kind: outboxKindEnum().notNull(),
    payload: jsonb().$type<Record<string, unknown>>().notNull(),
    dedupeKey: text().notNull().unique(),
    attempts: integer().notNull().default(0),
    nextAttemptAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    lockedUntil: timestamp({ withTimezone: true }),
    doneAt: timestamp({ withTimezone: true }),
    lastError: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('outbox_pending_next_attempt_idx')
      .on(table.nextAttemptAt, table.id)
      .where(sql`${table.doneAt} IS NULL AND ${table.attempts} < 8`),
    index('outbox_dead_created_idx')
      .on(table.createdAt.desc(), table.id.desc())
      .where(sql`${table.doneAt} IS NULL AND ${table.attempts} >= 8`),
    index('outbox_pending_refund_id_idx')
      .on(sql`(${table.payload}->>'refundId')`)
      .where(sql`${table.kind} = 'send_refund' AND ${table.doneAt} IS NULL`),
    check('outbox_dedupe_key_non_empty', sql`btrim(${table.dedupeKey}) <> ''`),
    check('outbox_attempts_non_negative', sql`${table.attempts} >= 0`),
  ],
);
