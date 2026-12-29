import type {
  AdminOrderCheckInRow,
  AdminOrderInvoiceRow,
  AdminOrderPaymentRow,
  AdminOrderRefundRow,
  AdminOrderTicketRow,
  OrderTimelineEvent,
} from './types';

export interface BuildOrderTimelineInput {
  orderCode: string;
  orderCreatedAt: Date;
  currency: 'USD' | 'JPY';
  totalMinor: number;
  payments: readonly AdminOrderPaymentRow[];
  tickets: readonly AdminOrderTicketRow[];
  invoices: readonly AdminOrderInvoiceRow[];
  checkIns: readonly AdminOrderCheckInRow[];
  refunds: readonly AdminOrderRefundRow[];
}

interface SortableTimelineEvent {
  event: OrderTimelineEvent;
  sortAt: number;
  seq: number;
}

const EVENT_PRIORITY: Record<OrderTimelineEvent['kind'], number> = {
  order_held: 1,
  payment_started: 2,
  payment_succeeded: 3,
  payment_declined: 3,
  payment_expired: 3,
  tickets_issued: 4,
  invoice_issued: 5,
  ticket_checked_in: 6,
  ticket_cancelled: 7,
  refund_created: 8,
  adjustment_issued: 9,
  refund_failed: 10,
  refund_succeeded: 11,
};

function pushEvent(
  list: SortableTimelineEvent[],
  event: OrderTimelineEvent,
  sortAnchor: Date,
): void {
  list.push({ event, sortAt: sortAnchor.getTime(), seq: list.length });
}

function appendPaymentEvents(
  list: SortableTimelineEvent[],
  payments: readonly AdminOrderPaymentRow[],
): void {
  for (const p of payments) {
    pushEvent(list, {
      kind: 'payment_started',
      at: p.createdAt,
      detail: `${p.gateway} (${p.gatewayRef})`,
      gateway: p.gateway,
      gatewayRef: p.gatewayRef,
      amountMinor: p.amountMinor,
      currency: p.currency,
      status: p.status,
    }, p.createdAt);
    if (p.status === 'succeeded' && p.paidAt) {
      pushEvent(list, {
        kind: 'payment_succeeded',
        at: p.paidAt,
        detail: `${p.gateway} (${p.gatewayRef})`,
        gateway: p.gateway,
        gatewayRef: p.gatewayRef,
        amountMinor: p.amountMinor,
        currency: p.currency,
      }, p.paidAt);
    } else if (p.status === 'declined' || p.status === 'expired') {
      pushEvent(list, {
        kind: p.status === 'declined' ? 'payment_declined' : 'payment_expired',
        at: p.createdAt,
        detail: `${p.gateway} (${p.gatewayRef})`,
        gateway: p.gateway,
        gatewayRef: p.gatewayRef,
        amountMinor: p.amountMinor,
        currency: p.currency,
      }, p.createdAt);
    }
  }
}

function appendTicketAndCheckInEvents(
  list: SortableTimelineEvent[],
  tickets: readonly AdminOrderTicketRow[],
  checkIns: readonly AdminOrderCheckInRow[],
): void {
  if (tickets.length > 0) {
    const earliest = tickets.reduce(
      (min, t) => (t.createdAt.getTime() < min.getTime() ? t.createdAt : min),
      tickets[0]!.createdAt,
    );
    pushEvent(list, {
      kind: 'tickets_issued',
      at: earliest,
      detail: tickets.map((t) => t.code).join(', '),
    }, earliest);
  }
  for (const t of tickets) {
    if (t.cancelledAt) {
      pushEvent(list, {
        kind: 'ticket_cancelled',
        at: t.cancelledAt,
        detail: t.code,
      }, t.cancelledAt);
    }
  }
  for (const ci of checkIns) {
    pushEvent(list, {
      kind: 'ticket_checked_in',
      at: ci.checkedInAt,
      detail: `${ci.ticketCode ?? '-'} · ${ci.gate} (${ci.result})`,
      status: ci.result,
    }, ci.checkedInAt);
  }
}

function appendInvoiceAndRefundEvents(
  list: SortableTimelineEvent[],
  invoices: readonly AdminOrderInvoiceRow[],
  refunds: readonly AdminOrderRefundRow[],
): void {
  for (const inv of invoices) {
    pushEvent(list, {
      kind: inv.kind === 'adjustment' ? 'adjustment_issued' : 'invoice_issued',
      at: inv.issuedAt,
      detail: inv.number,
      amountMinor: inv.totalMinor,
      currency: inv.currency,
    }, inv.issuedAt);
  }
  for (const r of refunds) {
    pushEvent(list, {
      kind: 'refund_created',
      at: r.createdAt,
      detail: r.reason,
      amountMinor: r.amountMinor,
      currency: r.currency,
      status: r.status,
    }, r.createdAt);
    if (r.lastFailedAt) {
      pushEvent(list, {
        kind: 'refund_failed',
        at: r.lastFailedAt,
        detail: r.reason,
        amountMinor: r.amountMinor,
        currency: r.currency,
        status: r.status,
      }, r.lastFailedAt);
    } else if (r.status === 'failed') {
      pushEvent(list, {
        kind: 'refund_failed',
        at: null,
        detail: r.reason,
        amountMinor: r.amountMinor,
        currency: r.currency,
        status: r.status,
      }, r.createdAt);
    }
    if (r.status === 'succeeded') {
      pushEvent(list, {
        kind: 'refund_succeeded',
        at: r.succeededAt,
        detail: r.reason,
        amountMinor: r.amountMinor,
        currency: r.currency,
        status: r.status,
      }, r.succeededAt ?? r.createdAt);
    }
  }
}

export function buildOrderTimeline(input: BuildOrderTimelineInput): OrderTimelineEvent[] {
  const list: SortableTimelineEvent[] = [];
  pushEvent(list, {
    kind: 'order_held',
    at: input.orderCreatedAt,
    detail: input.orderCode,
    amountMinor: input.totalMinor,
    currency: input.currency,
  }, input.orderCreatedAt);

  appendPaymentEvents(list, input.payments);
  appendTicketAndCheckInEvents(list, input.tickets, input.checkIns);
  appendInvoiceAndRefundEvents(list, input.invoices, input.refunds);

  return list
    .sort((a, b) => {
      const diff = a.sortAt - b.sortAt;
      if (diff !== 0) return diff;
      const prioDiff = EVENT_PRIORITY[a.event.kind] - EVENT_PRIORITY[b.event.kind];
      return prioDiff !== 0 ? prioDiff : a.seq - b.seq;
    })
    .map((entry) => entry.event);
}
