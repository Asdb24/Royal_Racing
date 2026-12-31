import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import type { TrackDirection } from '@/lib/stand-names';
import { verifyActorRow } from '@/modules/access';
import type { Role, Viewer } from '@/modules/identity';
import { lockResaleListingsForOrder } from './refund-resale-lock';
import type { RefundActiveAddOn, RefundActiveTicket, RefundOrderPreRead, RefundPendingTransfer } from './refund-types';

export async function preReadOrderForRefund(tdb: Db, orderId: number): Promise<RefundOrderPreRead | null> {
  const ref = (await queryRows<{ race_day_id: number; package_id: number | null; user_id: string | null; is_demo: boolean }>(
    tdb, sql`SELECT race_day_id, package_id, user_id, is_demo FROM orders WHERE id = ${orderId}`,
  ))[0];
  if (!ref) return null;
  const dayIdRows = await queryRows<{ race_day_id: number }>(
    tdb, sql`SELECT DISTINCT race_day_id FROM order_items WHERE order_id = ${orderId} ORDER BY race_day_id ASC`,
  );
  const holderRows = await queryRows<{ holder_id: string }>(
    tdb, sql`SELECT DISTINCT holder_id FROM tickets WHERE order_id = ${orderId} AND holder_id IS NOT NULL`,
  );
  const packageId = ref.package_id === null ? null : Number(ref.package_id);
  const dayIds = [...new Set([Number(ref.race_day_id), ...dayIdRows.map((r) => Number(r.race_day_id))])].sort((a, b) => a - b);
  return { race_day_id: Number(ref.race_day_id), package_id: packageId, user_id: ref.user_id, is_demo: Boolean(ref.is_demo), dayIds, holderIds: holderRows.map((h) => h.holder_id) };
}

/** Canonical steps 1-2: race_days ORDER BY id ASC FOR SHARE, then packages FOR SHARE. */
export async function lockRefundDaysAndPackage(tdb: Db, dayIds: readonly number[], packageId: number | null) {
  const sorted = [...new Set(dayIds)].sort((a, b) => a - b);
  const dayRows = sorted.length === 0 ? [] : await queryRows<{
    id: number; on_date: string; direction: TrackDirection; venue_name_en: string; venue_name_ja: string | null;
  }>(
    tdb,
    sql`
      SELECT rd.id, rd.on_date, v.direction, v.name_en AS venue_name_en, v.name_ja AS venue_name_ja
      FROM race_days rd JOIN venues v ON v.id = rd.venue_id
      WHERE rd.id IN (${sql.join(sorted.map((id) => sql`${id}::int`), sql`, `)}) ORDER BY rd.id ASC FOR SHARE OF rd
    `,
  );
  if (packageId !== null) await tdb.execute(sql`SELECT id FROM packages WHERE id = ${packageId} FOR SHARE`);
  return dayRows;
}

/** Canonical step 5: single sorted query on users FOR UPDATE + live actor verification. */
export async function lockRefundUsers(
  tdb: Db, actorId: string | undefined, orderUserId: string | null, holderIds: readonly string[],
): Promise<{ status: 'OK'; actor: Viewer | null } | { status: 'UNAUTHENTICATED' | 'FORBIDDEN' }> {
  const allIds = [...new Set([...(actorId ? [actorId] : []), ...(orderUserId ? [orderUserId] : []), ...holderIds])].sort();
  if (allIds.length === 0) return { status: 'OK', actor: null };
  const rows = await queryRows<{
    id: string;
    name: string;
    email: string;
    email_verified: boolean;
    role: Role;
    locale: 'en' | 'ja' | 'vi';
    is_demo: boolean;
    demo_expires_at: Date | string | null;
    db_now: Date | string;
  }>(
    tdb,
    sql`SELECT id, name, email, email_verified, role, locale, is_demo, demo_expires_at, clock_timestamp() AS db_now FROM users WHERE id IN (${sql.join(allIds.map((id) => sql`${id}::text`), sql`, `)}) ORDER BY id ASC FOR UPDATE`,
  );
  if (!actorId) return { status: 'OK', actor: null };
  const actorRow = rows.find((r) => r.id === actorId);
  const verified = verifyActorRow(
    actorRow && {
      id: actorRow.id,
      name: actorRow.name,
      email: actorRow.email,
      emailVerified: Boolean(actorRow.email_verified),
      role: actorRow.role,
      locale: actorRow.locale,
      isDemo: Boolean(actorRow.is_demo),
      demoExpiresAt: actorRow.demo_expires_at,
      dbNow: actorRow.db_now,
    },
    ['admin'],
  );
  return verified.ok ? { status: 'OK', actor: verified.value } : { status: verified.error };
}

export async function lockTicketTransfersForOrder(tdb: Db, ticketIds: readonly number[]): Promise<RefundPendingTransfer[]> {
  if (ticketIds.length === 0) return [];
  const rows = await queryRows<{ id: number; ticket_id: number; to_email: string; status: string }>(
    tdb,
    sql`SELECT id, ticket_id, to_email, status FROM ticket_transfers WHERE ticket_id IN (${sql.join(ticketIds.map((id) => sql`${id}::int`), sql`, `)}) ORDER BY id ASC FOR UPDATE`,
  );
  return rows.filter((r) => r.status === 'pending').map((r) => ({ id: Number(r.id), ticket_id: Number(r.ticket_id), to_email: r.to_email }));
}

/** Canonical steps 9-13: seats -> seat_claims -> tickets -> ticket_transfers -> resale_listings, then add-ons and clock_timestamp(). */
export async function lockRefundInventory(tdb: Db, orderId: number) {
  const seatRows = await queryRows<{ seat_id: number }>(tdb, sql`SELECT DISTINCT seat_id FROM order_items WHERE order_id = ${orderId} ORDER BY seat_id`);
  if (seatRows.length > 0) {
    await tdb.execute(sql`SELECT id FROM seats WHERE id IN (${sql.join(seatRows.map((s) => sql`${Number(s.seat_id)}::int`), sql`, `)}) ORDER BY id FOR NO KEY UPDATE`);
  }
  await tdb.execute(sql`SELECT race_day_id, seat_id FROM seat_claims WHERE order_id = ${orderId} ORDER BY race_day_id ASC, seat_id ASC FOR UPDATE`);
  const allTickets = await queryRows<Omit<RefundActiveTicket, 'status'> & { status: 'valid' | 'used' | 'cancelled' }>(tdb, sql`
    SELECT t.id, t.code, t.race_day_id, rd.on_date, v.direction, v.name_en AS venue_name_en, v.name_ja AS venue_name_ja,
      t.seat_id, oi.stand_id, t.holder_id, t.status, t.used_at, oi.price_minor, st.code AS stand_code, st.kind AS stand_kind, s.row, s.number
    FROM tickets t JOIN order_items oi ON oi.id = t.order_item_id JOIN race_days rd ON rd.id = t.race_day_id
    JOIN venues v ON v.id = rd.venue_id JOIN stands st ON st.id = oi.stand_id JOIN seats s ON s.id = t.seat_id
    WHERE t.order_id = ${orderId} ORDER BY t.id ASC FOR UPDATE OF t
  `);
  const ticketIds = allTickets.map((t) => Number(t.id));
  const pendingTransfers = await lockTicketTransfersForOrder(tdb, ticketIds);
  // Bundle tickets cannot be resold, so every listing here belongs to the one race day of the order.
  const activeResaleListingIds = await lockResaleListingsForOrder(tdb, ticketIds);
  const allAddOns = await queryRows<RefundActiveAddOn & { cancelled_at: Date | string | null }>(tdb, sql`
    SELECT oa.id, rdao.race_day_id, rd.on_date, v.name_en AS venue_name_en, v.name_ja AS venue_name_ja,
      a.kind, a.name_en, a.name_ja, a.name_vi, oa.quantity, oa.unit_minor, oa.cancelled_at
    FROM order_add_ons oa JOIN race_day_add_ons rdao ON rdao.id = oa.race_day_add_on_id
    JOIN race_days rd ON rd.id = rdao.race_day_id JOIN venues v ON v.id = rd.venue_id JOIN add_ons a ON a.id = rdao.add_on_id
    WHERE oa.order_id = ${orderId} ORDER BY oa.id ASC
  `);
  const now = new Date((await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`))[0]!.now);
  return { allTickets, allAddOns, pendingTransfers, activeResaleListingIds, now };
}
