import { boolean, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

export const imports = pgTable('imports', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  startedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  file: text().notNull(),
  added: integer().notNull(),
  changed: integer().notNull(),
  missing: integer().notNull(),
  ok: boolean().notNull(),
});
