import { asc, desc, eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import {
  addOns,
  checkIns,
  invoices,
  orderAddOns,
  orders,
  payments,
  raceDayAddOns,
  raceDays,
  refunds,
  tickets,
  users,
  venues,
} from '@/db/schema';
import type {
  AdminOrderAddOnRow,
  AdminOrderCheckInRow,
  AdminOrderInvoiceRow,
  AdminOrderPaymentRow,
  AdminOrderRefundRow,
  AdminOrderTicketRow,
} from './types';

export async function fetchOrderHeader(db: Db, code: string) {
  const [row] = await db
    .select({
      id: orders.id,
      code: orders.code,
      status: orders.status,
      currency: orders.currency,
      totalMinor: orders.totalMinor,
      addOnsMinor: orders.addOnsMinor,
      taxRateBps: orders.taxRateBps,
      locale: orders.locale,
      expiresAt: orders.expiresAt,
      extensions: orders.extensions,
      createdAt: orders.createdAt,
      isDemo: orders.isDemo,
      buyerId: users.id,
      buyerName: users.name,
      buyerEmail: users.email,
      buyerIsDemo: users.isDemo,
      raceDayId: raceDays.id,
      raceDaySlug: raceDays.slug,
      onDate: raceDays.onDate,
      firstRaceAt: raceDays.firstRaceAt,
      raceDayStatus: raceDays.status,
      venueNameEn: venues.nameEn,
      venueNameJa: venues.nameJa,
      venueTimezone: venues.timezone,
    })
    .from(orders)
    .leftJoin(users, eq(orders.userId, users.id))
    .innerJoin(raceDays, eq(orders.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(eq(orders.code, code.trim().toUpperCase()));
  return row ?? null;
}

export async function fetchOrderTickets(db: Db, orderId: number): Promise<AdminOrderTicketRow[]> {
  const rows = await queryRows<{
    id: number;
    code: string;
    status: 'valid' | 'used' | 'cancelled';
    stand_code: 'bend' | 'main' | 'finish' | 'standing';
    stand_kind: 'reserved' | 'general';
    row: string;
    number: number;
    price_minor: number;
    used_at: Date | string | null;
    cancelled_at: Date | string | null;
    created_at: Date | string;
    admitted_gate: string | null;
    admitted_at: Date | string | null;
    admitted_staff_name: string | null;
  }>(
    db,
    sql`
      SELECT
        t.id, t.code, t.status,
        st.code AS stand_code, st.kind AS stand_kind,
        s.row, s.number, oi.price_minor,
        t.used_at, t.cancelled_at, t.created_at,
        ci.gate AS admitted_gate, ci.checked_in_at AS admitted_at,
        staff.name AS admitted_staff_name
      FROM tickets t
      JOIN order_items oi ON oi.id = t.order_item_id
      JOIN stands st ON st.id = oi.stand_id
      JOIN seats s ON s.id = t.seat_id
      LEFT JOIN LATERAL (
        SELECT gate, checked_in_at, staff_id
        FROM check_ins
        WHERE ticket_id = t.id AND result = 'admitted'
        ORDER BY checked_in_at DESC, id DESC
        LIMIT 1
      ) ci ON true
      LEFT JOIN users staff ON staff.id = ci.staff_id
      WHERE t.order_id = ${orderId}
      ORDER BY t.id ASC
    `,
  );
  return rows.map((r) => ({
    id: Number(r.id),
    code: r.code,
    status: r.status,
    standCode: r.stand_code,
    standKind: r.stand_kind,
    row: r.row,
    number: Number(r.number),
    priceMinor: Number(r.price_minor),
    usedAt: r.used_at ? new Date(r.used_at) : null,
    cancelledAt: r.cancelled_at ? new Date(r.cancelled_at) : null,
    createdAt: new Date(r.created_at),
    admittedGate: r.admitted_gate,
    admittedAt: r.admitted_at ? new Date(r.admitted_at) : null,
    admittedStaffName: r.admitted_staff_name,
  }));
}

export async function fetchOrderAddOns(db: Db, orderId: number): Promise<AdminOrderAddOnRow[]> {
  const rows = await db
    .select({
      id: orderAddOns.id,
      kind: addOns.kind,
      nameEn: addOns.nameEn,
      nameJa: addOns.nameJa,
      nameVi: addOns.nameVi,
      quantity: orderAddOns.quantity,
      unitMinor: orderAddOns.unitMinor,
      cancelledAt: orderAddOns.cancelledAt,
    })
    .from(orderAddOns)
    .innerJoin(raceDayAddOns, eq(orderAddOns.raceDayAddOnId, raceDayAddOns.id))
    .innerJoin(addOns, eq(raceDayAddOns.addOnId, addOns.id))
    .where(eq(orderAddOns.orderId, orderId))
    .orderBy(asc(orderAddOns.id));

  return rows.map((r) => ({ ...r, totalMinor: r.unitMinor * r.quantity }));
}

export async function fetchOrderPayments(db: Db, orderId: number): Promise<AdminOrderPaymentRow[]> {
  return db
    .select({
      id: payments.id,
      gateway: payments.gateway,
      gatewayRef: payments.gatewayRef,
      chargeRef: payments.chargeRef,
      status: payments.status,
      amountMinor: payments.amountMinor,
      currency: payments.currency,
      cardBrand: payments.cardBrand,
      cardLast4: payments.cardLast4,
      paidAt: payments.paidAt,
      createdAt: payments.createdAt,
    })
    .from(payments)
    .where(eq(payments.orderId, orderId))
    .orderBy(desc(payments.id));
}

export async function fetchOrderRefunds(db: Db, orderId: number): Promise<AdminOrderRefundRow[]> {
  return db
    .select({
      id: refunds.id,
      paymentId: refunds.paymentId,
      amountMinor: refunds.amountMinor,
      currency: payments.currency,
      reason: refunds.reason,
      status: refunds.status,
      note: refunds.note,
      key: refunds.key,
      attempt: refunds.attempt,
      gatewayRef: refunds.gatewayRef,
      succeededAt: refunds.succeededAt,
      lastFailedAt: refunds.lastFailedAt,
      createdAt: refunds.createdAt,
    })
    .from(refunds)
    .innerJoin(payments, eq(refunds.paymentId, payments.id))
    .where(eq(refunds.orderId, orderId))
    .orderBy(desc(refunds.id));
}

export async function fetchOrderInvoices(db: Db, orderId: number): Promise<AdminOrderInvoiceRow[]> {
  return db
    .select({
      id: invoices.id,
      number: invoices.number,
      kind: invoices.kind,
      totalMinor: invoices.totalMinor,
      currency: invoices.currency,
      issuedAt: invoices.issuedAt,
    })
    .from(invoices)
    .where(eq(invoices.orderId, orderId))
    .orderBy(asc(invoices.id));
}

export async function fetchOrderCheckIns(db: Db, orderId: number): Promise<AdminOrderCheckInRow[]> {
  return db
    .select({
      id: checkIns.id,
      ticketCode: tickets.code,
      gate: checkIns.gate,
      result: checkIns.result,
      reason: checkIns.reason,
      staffName: users.name,
      checkedInAt: checkIns.checkedInAt,
    })
    .from(checkIns)
    .innerJoin(tickets, eq(checkIns.ticketId, tickets.id))
    .leftJoin(users, eq(checkIns.staffId, users.id))
    .where(eq(tickets.orderId, orderId))
    .orderBy(desc(checkIns.checkedInAt), desc(checkIns.id));
}
