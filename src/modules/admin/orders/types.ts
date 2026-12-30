import type { Currency } from '../types';

export type OrderStatus =
  | 'pending' | 'paid' | 'expired' | 'cancelled' | 'partially_refunded' | 'refunded';

export type TicketStatus = 'valid' | 'used' | 'cancelled';
export type PaymentStatus = 'open' | 'succeeded' | 'declined' | 'expired';
export type RefundStatus = 'queued' | 'sent' | 'succeeded' | 'failed';
export type RefundReason =
  | 'customer' | 'admin' | 'race_day_cancelled' | 'late_payment' | 'amount_mismatch';

export interface AdminOrderFilter {
  q?: string;
  raceDay?: string;
  status?: OrderStatus;
  page?: number;
}

export interface AdminOrderSummary {
  id: number;
  code: string;
  status: OrderStatus;
  currency: Currency;
  totalMinor: number;
  createdAt: Date;
  buyerName: string | null;
  buyerEmail: string | null;
  raceDayId: number;
  raceDaySlug: string;
  onDate: string;
  venueNameEn: string;
  venueNameJa: string | null;
  ticketCount: number;
  refundCount: number;
}

export interface AdminOrderListResult {
  items: AdminOrderSummary[];
  total: number;
  page: number;
  pages: number;
}

export type OrderTimelineEventKind =
  | 'order_held' | 'payment_started' | 'payment_succeeded' | 'payment_declined'
  | 'payment_expired' | 'tickets_issued' | 'invoice_issued' | 'ticket_checked_in'
  | 'ticket_cancelled' | 'refund_created' | 'refund_failed' | 'refund_succeeded'
  | 'adjustment_issued';

export interface OrderTimelineEvent {
  kind: OrderTimelineEventKind;
  at: Date | null;
  detail: string;
  gateway?: 'stripe' | 'simulator';
  gatewayRef?: string;
  amountMinor?: number;
  currency?: Currency;
  status?: string;
}

export interface AdminOrderTicketRow {
  id: number;
  code: string;
  status: TicketStatus;
  standCode: 'bend' | 'main' | 'finish' | 'standing';
  standKind: 'reserved' | 'general';
  row: string;
  number: number;
  priceMinor: number;
  usedAt: Date | null;
  cancelledAt: Date | null;
  createdAt: Date;
  admittedGate: string | null;
  admittedAt: Date | null;
  admittedStaffName: string | null;
}

export interface AdminOrderAddOnRow {
  id: number;
  kind: 'parking' | 'meal' | 'shuttle';
  nameEn: string;
  nameJa: string;
  nameVi: string;
  quantity: number;
  unitMinor: number;
  totalMinor: number;
  cancelledAt: Date | null;
}

export interface AdminOrderPaymentRow {
  id: number;
  gateway: 'stripe' | 'simulator';
  gatewayRef: string;
  chargeRef: string | null;
  status: PaymentStatus;
  amountMinor: number;
  currency: Currency;
  cardBrand: string | null;
  cardLast4: string | null;
  paidAt: Date | null;
  createdAt: Date;
}

export interface AdminOrderRefundRow {
  id: number;
  paymentId: number;
  amountMinor: number;
  currency: Currency;
  reason: RefundReason;
  status: RefundStatus;
  note: string | null;
  key: string;
  attempt: number;
  gatewayRef: string | null;
  succeededAt: Date | null;
  lastFailedAt: Date | null;
  createdAt: Date;
}

export interface AdminOrderInvoiceRow {
  id: number;
  number: string;
  kind: 'invoice' | 'adjustment';
  totalMinor: number;
  currency: Currency;
  issuedAt: Date;
}

export interface AdminOrderCheckInRow {
  id: number;
  ticketCode: string | null;
  gate: string;
  result: 'admitted' | 'already_used' | 'wrong_day' | 'invalid';
  reason: string;
  staffName: string | null;
  checkedInAt: Date;
}

export interface AdminOrderRefundPreview {
  canRefund: boolean;
  alreadyRefunded: boolean;
  amountMinor: number;
  currency: Currency;
  validTicketCount: number;
  usedTicketCount: number;
  activeAddOnCount: number;
  includesAddOns: boolean;
}

export interface AdminOrderDetail {
  id: number;
  code: string;
  status: OrderStatus;
  currency: Currency;
  totalMinor: number;
  addOnsMinor: number;
  taxRateBps: number;
  locale: 'en' | 'ja' | 'vi';
  expiresAt: Date;
  extensions: number;
  createdAt: Date;
  buyer: {
    id: string | null;
    name: string | null;
    email: string | null;
  };
  raceDay: {
    id: number;
    slug: string;
    onDate: string;
    firstRaceAt: Date;
    status: 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled';
    venueNameEn: string;
    venueNameJa: string | null;
    venueTimezone: string;
  };
  tickets: AdminOrderTicketRow[];
  addOns: AdminOrderAddOnRow[];
  payments: AdminOrderPaymentRow[];
  refunds: AdminOrderRefundRow[];
  invoices: AdminOrderInvoiceRow[];
  checkIns: AdminOrderCheckInRow[];
  timeline: OrderTimelineEvent[];
  refundPreview: AdminOrderRefundPreview;
}

export type AdminRefundOrderError =
  | 'UNAUTHENTICATED' | 'FORBIDDEN' | 'DEMO_READ_ONLY' | 'NOT_FOUND' | 'NOTE_REQUIRED'
  | 'NOTE_TOO_LONG' | 'ALREADY_REFUNDED' | 'NOT_REFUNDABLE'
  | { code: 'AMOUNT_CHANGED'; latestAmountMinor: number };

export interface AdminRefundOrderResult {
  orderId: number;
  refundId: number | null;
  refundMinor: number;
  currency: Currency;
  alreadyRefunded: boolean;
}

export interface CancelRaceDayCurrencyTotal {
  currency: Currency;
  amountMinor: number;
  orderCount: number;
  ticketCount: number;
}

export interface CancelRaceDayPreview {
  raceDay: {
    id: number;
    slug: string;
    onDate: string;
    firstRaceAt: Date;
    status: 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled';
    gateOpen: boolean;
  };
  venue: {
    id: number;
    nameEn: string;
    nameJa: string | null;
    timezone: string;
    currency: Currency;
  };
  pendingOrders: number;
  refundableOrders: number;
  refundableTickets: number;
  activeAddOns: number;
  totalsByCurrency: CancelRaceDayCurrencyTotal[];
  canCancel: boolean;
  isResuming: boolean;
}

export interface CancelRaceDayExpectedSnapshot {
  pendingOrders: number;
  refundableOrders: number;
  totalsByCurrency: ReadonlyArray<{ currency: Currency; amountMinor: number }>;
}

export interface CancelRaceDaySnapshot {
  pendingOrders: number;
  refundableOrders: number;
  refundableTickets: number;
  activeAddOns: number;
  totalsByCurrency: CancelRaceDayCurrencyTotal[];
}

export type AdminCancelRaceDayError =
  | 'UNAUTHENTICATED' | 'FORBIDDEN' | 'DEMO_READ_ONLY' | 'NOT_FOUND' | 'NOTE_REQUIRED'
  | 'NOTE_TOO_LONG' | 'ALREADY_FINISHED' | 'CONFIRMATION_MISMATCH'
  | { code: 'PREVIEW_CHANGED'; latest: CancelRaceDaySnapshot };

export interface AdminCancelRaceDayResult {
  raceDayId: number;
  expiredOrders: number;
  refundedOrders: number;
  refundedMinor: number;
  remainingPendingOrders: number;
  remainingPaidOrders: number;
}

export type AdminRecoveryError =
  | 'UNAUTHENTICATED' | 'FORBIDDEN' | 'DEMO_READ_ONLY' | 'NOT_FOUND' | 'NOT_FAILED'
  | 'NOT_DEAD' | 'REFUND_ALREADY_SUCCEEDED' | 'REFUND_STILL_PENDING' | 'LOOKUP_UNAVAILABLE';
