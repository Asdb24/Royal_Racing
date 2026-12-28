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
};

function appendPaymentEvents(
  events: OrderTimelineEvent[],
  payments: readonly AdminOrderPaymentRow[],
): void {
  for (const p of payments) {
    events.push({
      kind: 'payment_started',
      at: p.createdAt,
      detail: `${p.gateway} (${p.gatewayRef})`,
      amountMinor: p.amountMinor,
      currency: p.currency,
      status: p.status,
    });
    if (p.status === 'succeeded' && p.paidAt) {
      events.push({
        kind: 'payment_succeeded',
        at: p.paidAt,
        detail: `${p.gateway} (${p.gatewayRef})`,
        amountMinor: p.amountMinor,
        currency: p.currency,
      });
    } else if (p.status === 'declined') {
      events.push({
        kind: 'payment_declined',
        at: p.createdAt,
        detail: `${p.gateway} (${p.gatewayRef})`,
        amountMinor: p.amountMinor,
        currency: p.currency,
      });
    } else if (p.status === 'expired') {
      events.push({
        kind: 'payment_expired',
        at: p.createdAt,
        detail: `${p.gateway} (${p.gatewayRef})`,
        amountMinor: p.amountMinor,
        currency: p.currency,
      });
    }
  }
}

function appendTicketAndCheckInEvents(
  events: OrderTimelineEvent[],
  tickets: readonly AdminOrderTicketRow[],
  checkIns: readonly AdminOrderCheckInRow[],
): void {
  if (tickets.length > 0) {
    const earliest = tickets.reduce(
      (min, t) => (t.createdAt.getTime() < min.getTime() ? t.createdAt : min),
      tickets[0]!.createdAt,
    );
    events.push({
      kind: 'tickets_issued',
      at: earliest,
      detail: tickets.map((t) => t.code).join(', '),
    });
  }
  for (const t of tickets) {
    if (t.cancelledAt) {
      events.push({
        kind: 'ticket_cancelled',
        at: t.cancelledAt,
        detail: t.code,
      });
    }
  }
  for (const ci of checkIns) {
    events.push({
      kind: 'ticket_checked_in',
      at: ci.checkedInAt,
      detail: `${ci.ticketCode ?? '—'} · ${ci.gate} (${ci.result})`,
      status: ci.result,
    });
  }
}

function appendInvoiceAndRefundEvents(
  events: OrderTimelineEvent[],
  invoices: readonly AdminOrderInvoiceRow[],
  refunds: readonly AdminOrderRefundRow[],
): void {
  for (const inv of invoices) {
    events.push({
      kind: inv.kind === 'adjustment' ? 'adjustment_issued' : 'invoice_issued',
      at: inv.issuedAt,
      detail: inv.number,
      amountMinor: inv.totalMinor,
      currency: inv.currency,
    });
  }
  for (const r of refunds) {
    events.push({
      kind: 'refund_created',
      at: r.createdAt,
      detail: r.reason,
      amountMinor: r.amountMinor,
      currency: r.currency,
      status: r.status,
    });
  }
}

export function buildOrderTimeline(input: BuildOrderTimelineInput): OrderTimelineEvent[] {
  const events: OrderTimelineEvent[] = [
    {
      kind: 'order_held',
      at: input.orderCreatedAt,
      detail: input.orderCode,
      amountMinor: input.totalMinor,
      currency: input.currency,
    },
  ];

  appendPaymentEvents(events, input.payments);
  appendTicketAndCheckInEvents(events, input.tickets, input.checkIns);
  appendInvoiceAndRefundEvents(events, input.invoices, input.refunds);

  return events.sort((a, b) => {
    const diff = a.at.getTime() - b.at.getTime();
    if (diff !== 0) return diff;
    return EVENT_PRIORITY[a.kind] - EVENT_PRIORITY[b.kind];
  });
}
