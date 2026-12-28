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
      .on(table.nextAttemptAt)
      .where(sql`${table.doneAt} IS NULL`),
    check('outbox_dedupe_key_non_empty', sql`btrim(${table.dedupeKey}) <> ''`),
    check('outbox_attempts_non_negative', sql`${table.attempts} >= 0`),
  ],
);
