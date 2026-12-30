import type { Currency } from '../types';
import type { AdminOrderRefundPreview, OrderStatus, TicketStatus } from './types';

export interface RefundPreviewInput {
  orderStatus: OrderStatus;
  currency: Currency;
  hasSettlingPayment: boolean;
  alreadyRefunded: boolean;
  activeResaleListingCount?: number;
  tickets: ReadonlyArray<{ status: TicketStatus; priceMinor: number }>;
  addOns: ReadonlyArray<{ cancelledAt: Date | null; totalMinor: number }>;
}

/**
 * Matches refundRemainingOrderTx 'admin' semantics:
 * - Only 'paid' or 'partially_refunded' orders with a settling payment are refundable.
 * - Valid tickets are always refunded.
 * - Active (non-cancelled) add-ons are included ONLY when no 'used' tickets remain.
 */
export function computeAdminRefundPreview(
  input: RefundPreviewInput,
): AdminOrderRefundPreview {
  const validTickets = input.tickets.filter((t) => t.status === 'valid');
  const usedTickets = input.tickets.filter((t) => t.status === 'used');
  const activeAddOns = input.addOns.filter((a) => a.cancelledAt === null);

  const includesAddOns = usedTickets.length === 0;
  const ticketTotal = validTickets.reduce((sum, t) => sum + t.priceMinor, 0);
  const addOnTotal = includesAddOns
    ? activeAddOns.reduce((sum, a) => sum + a.totalMinor, 0)
    : 0;
  const amountMinor = ticketTotal + addOnTotal;

  const statusAllowed =
    input.orderStatus === 'paid' || input.orderStatus === 'partially_refunded';
  const canRefund =
    !input.alreadyRefunded &&
    statusAllowed &&
    input.hasSettlingPayment &&
    (validTickets.length > 0 || (includesAddOns && activeAddOns.length > 0)) &&
    amountMinor > 0;

  return {
    canRefund,
    alreadyRefunded: input.alreadyRefunded,
    amountMinor,
    currency: input.currency,
    validTicketCount: validTickets.length,
    usedTicketCount: usedTickets.length,
    activeAddOnCount: activeAddOns.length,
    ...(input.activeResaleListingCount !== undefined
      ? { activeResaleListingCount: input.activeResaleListingCount }
      : {}),
    includesAddOns,
  };
}
