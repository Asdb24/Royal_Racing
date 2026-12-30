import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import {
  addOns, invoices, orderAddOns, orderItems, orders, packages, payments,
  raceDayAddOns, raceDays, refunds, seats, stands, tickets, venues,
} from '@/db/schema';
import type { TrackDirection } from '@/lib/stand-names';
import type { OrderBilling } from '@/db/schema/booking';
import { isWaitlistOrder } from '@/modules/booking';
import type { Currency, Gateway, Locale } from './events';

export interface OrderViewItem {
  orderItemId: number; raceDayId: number; onDate: string; firstRaceAt: Date;
  seatId: number; standCode: 'bend' | 'main' | 'finish' | 'standing';
  standKind: 'reserved' | 'general'; row: string; number: number; priceMinor: number;
  ticketCode: string | null; ticketStatus: 'valid' | 'used' | 'cancelled' | null;
  isTransferredOut: boolean; hasPendingTransfer: boolean;
}
export interface OrderViewAddOn {
  raceDayAddOnId: number; raceDayId: number; onDate: string; kind: 'parking' | 'meal' | 'shuttle';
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
  reason: 'customer' | 'admin' | 'race_day_cancelled' | 'late_payment' | 'amount_mismatch' | 'resale';
  status: 'queued' | 'sent' | 'succeeded' | 'failed';
  succeededAt: Date | null; lastFailedAt: Date | null; createdAt: Date;
}
export interface OrderViewInvoice {
  number: string; kind: 'invoice' | 'adjustment'; totalMinor: number; currency: Currency; issuedAt: Date;
}
export interface OrderView {
  id: number; code: string;
  packageId: number | null; packageNameEn: string | null; packageNameJa: string | null; packageNameVi: string | null;
  resaleListingId?: number | null;
  status: 'pending' | 'paid' | 'expired' | 'cancelled' | 'partially_refunded' | 'refunded';
  currency: Currency; totalMinor: number; addOnsMinor: number; taxRateBps: number;
  locale: Locale; billing: OrderBilling | null; expiresAt: Date; extensions: number; createdAt: Date;
  isWaitlistOrder: boolean;
  raceDay: { id: number; slug: string; onDate: string; firstRaceAt: Date; venueNameEn: string; venueNameJa: string | null; venueTimezone: string; venueDirection: TrackDirection };
  items: OrderViewItem[]; addOns: OrderViewAddOn[]; payments: OrderViewPayment[];
  refunds: OrderViewRefund[]; invoices: OrderViewInvoice[];
}

function maskCode(code: string): string {
  if (code.length <= 5) return code.slice(0, 1) + '•'.repeat(Math.max(0, code.length - 1));
  return `${code[0]}${'•'.repeat(code.length - 5)}${code.slice(-4)}`;
}

async function loadPendingTransferTicketIds(db: Db, ticketIds: readonly number[]): Promise<Set<number>> {
  const pendingSet = new Set<number>();
  if (ticketIds.length === 0) return pendingSet;
  const idList = sql.join(ticketIds.map((id) => sql`${id}::int`), sql`, `);
  const pendingRows = await queryRows<{ ticket_id: number }>(
    db,
    sql`SELECT ticket_id FROM ticket_transfers WHERE ticket_id IN (${idList}) AND status = 'pending' AND expires_at > clock_timestamp()`,
  );
  for (const r of pendingRows) pendingSet.add(Number(r.ticket_id));
  return pendingSet;
}

async function loadOrderRelations(db: Db, orderId: number, ownerUserId: string | null) {
  const [items, addOnRows, paymentRows, refundRows, invoiceRows] = await Promise.all([
    db.select({
      orderItemId: orderItems.id, raceDayId: orderItems.raceDayId, onDate: raceDays.onDate, firstRaceAt: raceDays.firstRaceAt,
      seatId: orderItems.seatId, standCode: stands.code, standKind: stands.kind,
      row: seats.row, number: seats.number, priceMinor: orderItems.priceMinor,
      ticketId: tickets.id, ticketCode: tickets.code, ticketStatus: tickets.status, ticketHolderId: tickets.holderId,
    }).from(orderItems)
      .innerJoin(raceDays, eq(orderItems.raceDayId, raceDays.id))
      .innerJoin(stands, eq(orderItems.standId, stands.id))
      .innerJoin(seats, eq(orderItems.seatId, seats.id))
      .leftJoin(tickets, eq(tickets.orderItemId, orderItems.id))
      .where(eq(orderItems.orderId, orderId)).orderBy(asc(raceDays.firstRaceAt), asc(orderItems.raceDayId), asc(orderItems.id)),
    db.select({
      raceDayAddOnId: orderAddOns.raceDayAddOnId, raceDayId: raceDayAddOns.raceDayId, onDate: raceDays.onDate, kind: addOns.kind,
      nameEn: addOns.nameEn, nameJa: addOns.nameJa, nameVi: addOns.nameVi,
      quantity: orderAddOns.quantity, unitMinor: orderAddOns.unitMinor, cancelledAt: orderAddOns.cancelledAt,
    }).from(orderAddOns)
      .innerJoin(raceDayAddOns, eq(orderAddOns.raceDayAddOnId, raceDayAddOns.id))
      .innerJoin(raceDays, eq(raceDayAddOns.raceDayId, raceDays.id))
      .innerJoin(addOns, eq(raceDayAddOns.addOnId, addOns.id))
      .where(eq(orderAddOns.orderId, orderId)).orderBy(asc(raceDays.firstRaceAt), asc(orderAddOns.id)),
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
  const pendingSet = await loadPendingTransferTicketIds(
    db,
    items.map((i) => i.ticketId).filter((id): id is number => id !== null),
  );
  return {
    items: items.map((i) => {
      const isTransferredOut = i.ticketStatus !== null && i.ticketHolderId !== ownerUserId;
      const hasPendingTransfer = i.ticketId !== null && pendingSet.has(i.ticketId);
      return {
        orderItemId: i.orderItemId, raceDayId: i.raceDayId, onDate: i.onDate, firstRaceAt: i.firstRaceAt,
        seatId: i.seatId, standCode: i.standCode, standKind: i.standKind,
        row: i.row, number: i.number, priceMinor: i.priceMinor,
        ticketCode: i.ticketCode ? (isTransferredOut ? maskCode(i.ticketCode) : i.ticketCode) : null,
        ticketStatus: i.ticketStatus,
        isTransferredOut,
        hasPendingTransfer,
      };
    }),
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
      packageId: orders.packageId, packageNameEn: packages.nameEn, packageNameJa: packages.nameJa, packageNameVi: packages.nameVi,
      resaleListingId: orders.resaleListingId,
      totalMinor: orders.totalMinor, addOnsMinor: orders.addOnsMinor, taxRateBps: orders.taxRateBps,
      locale: orders.locale, billing: orders.billing, expiresAt: orders.expiresAt, extensions: orders.extensions,
      createdAt: orders.createdAt, raceDayId: raceDays.id, raceDaySlug: raceDays.slug, onDate: raceDays.onDate,
      firstRaceAt: raceDays.firstRaceAt, venueNameEn: venues.nameEn, venueNameJa: venues.nameJa, venueTimezone: venues.timezone, venueDirection: venues.direction,
    })
    .from(orders)
    .leftJoin(packages, eq(orders.packageId, packages.id))
    .innerJoin(raceDays, eq(orders.raceDayId, raceDays.id))
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(and(eq(orders.code, input.code), eq(orders.userId, input.userId)));
  if (!row) return null;
  const [rel, waitlistOrder] = await Promise.all([
    loadOrderRelations(db, row.id, input.userId),
    isWaitlistOrder(db, row.id),
  ]);
  return {
    id: row.id, code: row.code, status: row.status, currency: row.currency,
    packageId: row.packageId ?? null, packageNameEn: row.packageNameEn ?? null,
    packageNameJa: row.packageNameJa ?? null, packageNameVi: row.packageNameVi ?? null,
    resaleListingId: row.resaleListingId ?? null,
    totalMinor: row.totalMinor, addOnsMinor: row.addOnsMinor, taxRateBps: row.taxRateBps,
    locale: row.locale, billing: row.billing, expiresAt: row.expiresAt, extensions: row.extensions, createdAt: row.createdAt,
    isWaitlistOrder: waitlistOrder,
    raceDay: {
      id: row.raceDayId, slug: row.raceDaySlug, onDate: row.onDate, firstRaceAt: row.firstRaceAt,
      venueNameEn: row.venueNameEn, venueNameJa: row.venueNameJa, venueTimezone: row.venueTimezone, venueDirection: row.venueDirection,
    },
    ...rel,
  };
}
