import { and, asc, desc, eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import {
  addOns, invoices, orderAddOns, orderItems, orders, payments,
  raceDayAddOns, raceDays, refunds, seats, stands, tickets, venues,
} from '@/db/schema';
import type { TrackDirection } from '@/lib/stand-names';
import type { OrderBilling } from '@/db/schema/booking';
import type { Currency, Gateway, Locale } from './events';

export interface OrderViewItem {
  orderItemId: number; seatId: number; standCode: 'bend' | 'main' | 'finish' | 'standing';
  standKind: 'reserved' | 'general'; row: string; number: number; priceMinor: number;
  ticketCode: string | null; ticketStatus: 'valid' | 'used' | 'cancelled' | null;
}
export interface OrderViewAddOn {
  raceDayAddOnId: number; kind: 'parking' | 'meal' | 'shuttle';
  nameEn: string; nameJa: string; nameVi: string;
  quantity: number; unitMinor: number; totalMinor: number; cancelledAt: Date | null;
}
export interface OrderViewPayment {
  id: number; gateway: Gateway; gatewayRef: string;
  status: 'open' | 'succeeded' | 'declined' | 'expired'; amountMinor: number;
  currency: Currency; cardBrand: string | null; cardLast4: string | null; paidAt: Date | null;
}
export interface OrderViewRefund {
  id: number; amountMinor: number;
  reason: 'customer' | 'admin' | 'race_day_cancelled' | 'late_payment' | 'amount_mismatch';
  status: 'queued' | 'sent' | 'succeeded' | 'failed';
  succeededAt: Date | null; lastFailedAt: Date | null; createdAt: Date;
}
export interface OrderViewInvoice {
  number: string; kind: 'invoice' | 'adjustment'; totalMinor: number; currency: Currency; issuedAt: Date;
}
export interface OrderView {
  id: number; code: string;
  status: 'pending' | 'paid' | 'expired' | 'cancelled' | 'partially_refunded' | 'refunded';
  currency: Currency; totalMinor: number; addOnsMinor: number; taxRateBps: number;
  locale: Locale; billing: OrderBilling | null; expiresAt: Date; extensions: number; createdAt: Date;
  raceDay: { id: number; slug: string; onDate: string; firstRaceAt: Date; venueNameEn: string; venueNameJa: string | null; venueTimezone: string; venueDirection: TrackDirection };
  items: OrderViewItem[]; addOns: OrderViewAddOn[]; payments: OrderViewPayment[];
  refunds: OrderViewRefund[]; invoices: OrderViewInvoice[];
}

async function loadOrderRelations(db: Db, orderId: number) {
  const [items, addOnRows, paymentRows, refundRows, invoiceRows] = await Promise.all([
    db.select({
      orderItemId: orderItems.id, seatId: orderItems.seatId, standCode: stands.code, standKind: stands.kind,
      row: seats.row, number: seats.number, priceMinor: orderItems.priceMinor,
      ticketCode: tickets.code, ticketStatus: tickets.status,
    }).from(orderItems)
      .innerJoin(stands, eq(orderItems.standId, stands.id))
      .innerJoin(seats, eq(orderItems.seatId, seats.id))
      .leftJoin(tickets, eq(tickets.orderItemId, orderItems.id))
      .where(eq(orderItems.orderId, orderId)).orderBy(asc(orderItems.id)),
    db.select({
      raceDayAddOnId: orderAddOns.raceDayAddOnId, kind: addOns.kind,
      nameEn: addOns.nameEn, nameJa: addOns.nameJa, nameVi: addOns.nameVi,
      quantity: orderAddOns.quantity, unitMinor: orderAddOns.unitMinor, cancelledAt: orderAddOns.cancelledAt,
    }).from(orderAddOns)
      .innerJoin(raceDayAddOns, eq(orderAddOns.raceDayAddOnId, raceDayAddOns.id))
      .innerJoin(addOns, eq(raceDayAddOns.addOnId, addOns.id))
      .where(eq(orderAddOns.orderId, orderId)).orderBy(asc(orderAddOns.id)),
    db.select({
      id: payments.id, gateway: payments.gateway, gatewayRef: payments.gatewayRef, status: payments.status,
      amountMinor: payments.amountMinor, currency: payments.currency, cardBrand: payments.cardBrand,
      cardLast4: payments.cardLast4, paidAt: payments.paidAt,
    }).from(payments).where(eq(payments.orderId, orderId)).orderBy(desc(payments.id)),
    db.select({
      id: refunds.id, amountMinor: refunds.amountMinor, reason: refunds.reason, status: refunds.status,
      succeededAt: refunds.succeededAt, lastFailedAt: refunds.lastFailedAt, createdAt: refunds.createdAt,
    }).from(refunds).where(eq(refunds.orderId, orderId)).orderBy(desc(refunds.id)),
    db.select({
      number: invoices.number, kind: invoices.kind, totalMinor: invoices.totalMinor, currency: invoices.currency, issuedAt: invoices.issuedAt,
    }).from(invoices).where(eq(invoices.orderId, orderId)).orderBy(asc(invoices.id)),
  ]);
  return {
    items,
    addOns: addOnRows.map((a) => ({ ...a, totalMinor: a.unitMinor * a.quantity })),
    payments: paymentRows,
    refunds: refundRows,
    invoices: invoiceRows,
  };
}

export async function getOrderView(db: Db, input: { userId: string; code: string }): Promise<OrderView | null> {
  const [row] = await db
    .select({
      id: orders.id, code: orders.code, status: orders.status, currency: orders.currency,
      totalMinor: orders.totalMinor, addOnsMinor: orders.addOnsMinor, taxRateBps: orders.taxRateBps,
      locale: orders.locale, billing: orders.billing, expiresAt: orders.expiresAt, extensions: orders.extensions,
      createdAt: orders.createdAt, raceDayId: raceDays.id, raceDaySlug: raceDays.slug, onDate: raceDays.onDate,
      firstRaceAt: raceDays.firstRaceAt, venueNameEn: venues.nameEn, venueNameJa: venues.nameJa, venueTimezone: venues.timezone, venueDirection: venues.direction,
    })
    .from(orders)
    .innerJoin(raceDays, eq(orders.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(and(eq(orders.code, input.code), eq(orders.userId, input.userId)));
  if (!row) return null;
  const rel = await loadOrderRelations(db, row.id);
  return {
    id: row.id, code: row.code, status: row.status, currency: row.currency,
    totalMinor: row.totalMinor, addOnsMinor: row.addOnsMinor, taxRateBps: row.taxRateBps,
    locale: row.locale, billing: row.billing, expiresAt: row.expiresAt, extensions: row.extensions, createdAt: row.createdAt,
    raceDay: {
      id: row.raceDayId, slug: row.raceDaySlug, onDate: row.onDate, firstRaceAt: row.firstRaceAt,
      venueNameEn: row.venueNameEn, venueNameJa: row.venueNameJa, venueTimezone: row.venueTimezone, venueDirection: row.venueDirection,
    },
    ...rel,
  };
}
