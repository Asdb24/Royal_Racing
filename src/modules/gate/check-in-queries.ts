import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import type { CheckInTicketSummary } from './types';

export interface StaffRow {
  id: string;
  email_verified: boolean;
  role: string;
  is_demo: boolean;
  demo_expires_at?: Date | string | null;
  db_now?: Date | string;
}

export interface LockedRaceDayRow {
  id: number;
  status: string;
  gate_open: boolean;
}

export interface TicketRefRow {
  ticket_id: number;
  order_id: number;
  race_day_id: number;
  user_id: string | null;
  holder_id: string | null;
  order_is_demo: boolean;
}

export interface LockedTicketRow {
  id: number;
  code: string;
  status: 'valid' | 'used' | 'cancelled';
  qr_version: number;
  used_at: Date | string | null;
  race_day_id: number;
  race_day_slug: string;
  on_date: string;
  venue_name_en: string;
  venue_name_ja: string | null;
  stand_code: 'bend' | 'main' | 'finish' | 'standing';
  stand_kind: 'reserved' | 'general';
  row: string;
  number: number;
  order_is_demo: boolean;
}

export interface CheckInScanRow {
  id: number;
  ticket_id: number | null;
  race_day_id: number;
  staff_id: string | null;
  gate: string;
  result: 'admitted' | 'already_used' | 'wrong_day' | 'invalid';
  reason: string;
  checked_in_at: Date | string;
}

export async function readStaffRow(db: Db, staffId: string): Promise<StaffRow | undefined> {
  const rows = await queryRows<StaffRow>(
    db,
    sql`SELECT id, email_verified, role, is_demo, demo_expires_at, clock_timestamp() AS db_now FROM users WHERE id = ${staffId}`,
  );
  return rows[0];
}

export async function lookupTicketRef(db: Db, code: string): Promise<TicketRefRow | undefined> {
  const rows = await queryRows<TicketRefRow>(
    db,
    sql`
      SELECT t.id AS ticket_id, t.order_id, t.race_day_id, o.user_id, t.holder_id, o.is_demo AS order_is_demo
      FROM tickets t
      JOIN orders o ON o.id = t.order_id
      WHERE t.code = ${code}
    `,
  );
  return rows[0];
}

export async function lockPendingTransfersForShare(
  tdb: Db,
  ticketId: number,
): Promise<Array<{ id: number; expires_at: Date | string }>> {
  return queryRows<{ id: number; expires_at: Date | string }>(
    tdb,
    sql`
      SELECT id, expires_at
      FROM ticket_transfers
      WHERE ticket_id = ${ticketId} AND status = 'pending'
      ORDER BY id
      FOR SHARE
    `,
  );
}

export async function lockRaceDays(tdb: Db, ids: number[]): Promise<Map<number, LockedRaceDayRow>> {
  const uniqueSorted = [...new Set(ids)].sort((a, b) => a - b);
  const idList = sql.join(uniqueSorted.map((id) => sql`${id}::int`), sql`, `);
  const rows = await queryRows<LockedRaceDayRow>(
    tdb,
    sql`SELECT id, status, gate_open FROM race_days WHERE id IN (${idList}) ORDER BY id FOR SHARE`,
  );
  return new Map(rows.map((row) => [Number(row.id), row]));
}

export async function lockUsers(tdb: Db, ids: string[]): Promise<Map<string, StaffRow>> {
  const uniqueSorted = [...new Set(ids)].sort();
  const idList = sql.join(uniqueSorted.map((id) => sql`${id}::text`), sql`, `);
  const rows = await queryRows<StaffRow>(
    tdb,
    sql`SELECT id, email_verified, role, is_demo, demo_expires_at, clock_timestamp() AS db_now FROM users WHERE id IN (${idList}) ORDER BY id FOR SHARE`,
  );
  return new Map(rows.map((row) => [row.id, row]));
}

export async function lockAndLoadTicket(
  tdb: Db,
  orderId: number,
  ticketId: number,
): Promise<LockedTicketRow | undefined> {
  await tdb.execute(sql`SELECT id FROM orders WHERE id = ${orderId} FOR SHARE`);
  const rows = await queryRows<LockedTicketRow>(
    tdb,
    sql`
      SELECT t.id, t.code, t.status, t.qr_version, t.used_at, t.race_day_id,
        rd.slug AS race_day_slug, rd.on_date,
        v.name_en AS venue_name_en, v.name_ja AS venue_name_ja,
        st.code AS stand_code, st.kind AS stand_kind,
        s.row, s.number,
        o.is_demo AS order_is_demo
      FROM tickets t
      JOIN orders o ON o.id = t.order_id
      JOIN order_items oi ON oi.id = t.order_item_id
      JOIN stands st ON st.id = oi.stand_id
      JOIN seats s ON s.id = t.seat_id
      JOIN race_days rd ON rd.id = t.race_day_id
      JOIN venues v ON v.id = rd.venue_id
      WHERE t.id = ${ticketId}
      FOR UPDATE OF t
    `,
  );
  return rows[0];
}

export async function lockActiveResaleForShare(
  tdb: Db,
  ticketId: number,
): Promise<boolean> {
  const rows = await queryRows<{ id: number }>(
    tdb,
    sql`
      SELECT id FROM resale_listings
      WHERE ticket_id = ${ticketId} AND status IN ('listed', 'held')
      ORDER BY id ASC
      FOR SHARE
    `,
  );
  return rows.length > 0;
}

export async function findPriorAdmitted(
  tdb: Db,
  ticketId: number,
): Promise<{ gate: string; checked_in_at: Date | string } | undefined> {
  const rows = await queryRows<{ gate: string; checked_in_at: Date | string }>(
    tdb,
    sql`
      SELECT gate, checked_in_at
      FROM check_ins
      WHERE ticket_id = ${ticketId} AND result = 'admitted'
      ORDER BY checked_in_at ASC, id ASC
      LIMIT 1
    `,
  );
  return rows[0];
}

export async function findScanIdRow(tdb: Db, scanId: string): Promise<CheckInScanRow | undefined> {
  const rows = await queryRows<CheckInScanRow>(
    tdb,
    sql`
      SELECT id, ticket_id, race_day_id, staff_id, gate, result, reason, checked_in_at
      FROM check_ins
      WHERE scan_id = ${scanId}
    `,
  );
  return rows[0];
}

export async function insertCheckInRow(
  tdb: Db,
  row: {
    ticketId: number | null;
    raceDayId: number;
    staffId: string;
    gate: string;
    result: 'admitted' | 'already_used' | 'wrong_day' | 'invalid';
    reason: string;
    scanId: string | null;
    checkedInAt: Date;
    ignoreScanConflict?: boolean;
  },
): Promise<boolean> {
  const conflictClause =
    row.ignoreScanConflict && row.scanId !== null
      ? sql`ON CONFLICT (scan_id) WHERE scan_id IS NOT NULL DO NOTHING`
      : sql``;
  const rows = await queryRows<{ id: number }>(
    tdb,
    sql`
      INSERT INTO check_ins (ticket_id, race_day_id, staff_id, gate, result, reason, scan_id, checked_in_at)
      VALUES (
        ${row.ticketId},
        ${row.raceDayId},
        ${row.staffId},
        ${row.gate},
        ${row.result}::check_in_result,
        ${row.reason},
        ${row.scanId},
        ${row.checkedInAt}
      )
      ${conflictClause}
      RETURNING id
    `,
  );
  return rows.length > 0;
}

export function toTicketSummary(row: LockedTicketRow): CheckInTicketSummary {
  const num = Number(row.number);
  return {
    code: row.code,
    raceDayId: Number(row.race_day_id),
    raceDaySlug: row.race_day_slug,
    onDate: row.on_date,
    venueNameEn: row.venue_name_en,
    venueNameJa: row.venue_name_ja,
    standCode: row.stand_code,
    standKind: row.stand_kind,
    row: row.row,
    number: num,
    seatLabel: row.stand_kind === 'reserved' ? `${row.row}${num}` : null,
  };
}
