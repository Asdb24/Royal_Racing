import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    actorId: text(),
    action: text().notNull(),
    entity: text().notNull(),
    entityId: text().notNull(),
    before: jsonb().$type<Record<string, unknown> | null>(),
    after: jsonb().$type<Record<string, unknown> | null>(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('audit_logs_created_idx').on(table.createdAt, table.id),
    index('audit_logs_entity_created_idx').on(table.entity, table.createdAt, table.id),
    index('audit_logs_actor_idx').on(table.actorId),
    check('audit_logs_actor_id_non_empty', sql`${table.actorId} IS NULL OR btrim(${table.actorId}) <> ''`),
    check('audit_logs_action_non_empty', sql`btrim(${table.action}) <> ''`),
    check('audit_logs_entity_non_empty', sql`btrim(${table.entity}) <> ''`),
    check('audit_logs_entity_id_non_empty', sql`btrim(${table.entityId}) <> ''`),
  ],
);
