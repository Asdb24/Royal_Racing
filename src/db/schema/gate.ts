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
import { checkInResultEnum } from './enums';
import { users } from './identity';
import { raceDays } from './race-days';
import { tickets } from './tickets';

export const checkIns = pgTable(
  'check_ins',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    ticketId: integer().references(() => tickets.id, { onDelete: 'restrict' }),
    raceDayId: integer()
      .notNull()
      .references(() => raceDays.id, { onDelete: 'restrict' }),
    staffId: text().references(() => users.id, { onDelete: 'set null' }),
    gate: text().notNull(),
    result: checkInResultEnum().notNull(),
    reason: text().notNull(),
    scanId: text(),
    checkedInAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('check_ins_ticket_admitted_unique')
      .on(table.ticketId)
      .where(sql`${table.result} = 'admitted' AND ${table.ticketId} IS NOT NULL`),
    uniqueIndex('check_ins_scan_id_unique')
      .on(table.scanId)
      .where(sql`${table.scanId} IS NOT NULL`),
    index('check_ins_ticket_idx').on(table.ticketId, table.checkedInAt),
    index('check_ins_race_day_result_idx').on(table.raceDayId, table.result),
    index('check_ins_staff_id_idx')
      .on(table.staffId)
      .where(sql`${table.staffId} IS NOT NULL`),
    check(
      'check_ins_gate_non_empty',
      sql`btrim(${table.gate}) <> '' AND length(${table.gate}) <= 64`,
    ),
    check('check_ins_reason_non_empty', sql`btrim(${table.reason}) <> ''`),
    check(
      'check_ins_admitted_requires_ticket',
      sql`${table.result} <> 'admitted' OR ${table.ticketId} IS NOT NULL`,
    ),
    check(
      'check_ins_scan_id_non_empty',
      sql`${table.scanId} IS NULL OR (btrim(${table.scanId}) <> '' AND length(${table.scanId}) <= 128)`,
    ),
  ],
);
