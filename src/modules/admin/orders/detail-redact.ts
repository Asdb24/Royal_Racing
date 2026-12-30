import { REDACTED_VALUE } from '@/modules/demo';
import { maskTicketCode } from '@/modules/tickets';
import type {
  AdminOrderAddOnRow,
  AdminOrderCheckInRow,
  AdminOrderInvoiceRow,
  AdminOrderPaymentRow,
  AdminOrderRefundRow,
  AdminOrderTicketRow,
} from './types';

export interface OrderRelations {
  tickets: AdminOrderTicketRow[];
  addOns: AdminOrderAddOnRow[];
  payments: AdminOrderPaymentRow[];
  refunds: AdminOrderRefundRow[];
  invoices: AdminOrderInvoiceRow[];
  checkIns: AdminOrderCheckInRow[];
}

export function redactOrderRelationsForDemoAdmin(rel: OrderRelations): OrderRelations {
  return {
    tickets: rel.tickets.map((t) => ({
      ...t,
      code: maskTicketCode(t.code),
      holderId: null,
      holderName: t.holderName !== null ? REDACTED_VALUE : null,
      admittedStaffName: t.admittedStaffName !== null ? REDACTED_VALUE : null,
    })),
    addOns: rel.addOns,
    payments: rel.payments.map((p) => ({
      ...p,
      gatewayRef: REDACTED_VALUE,
      chargeRef: p.chargeRef !== null ? REDACTED_VALUE : null,
      cardLast4: p.cardLast4 !== null ? '••••' : null,
    })),
    refunds: rel.refunds.map((r) => ({
      ...r,
      gatewayRef: r.gatewayRef !== null ? REDACTED_VALUE : null,
      note: r.note !== null ? REDACTED_VALUE : null,
    })),
    invoices: rel.invoices,
    checkIns: rel.checkIns.map((ci) => ({
      ...ci,
      ticketCode: ci.ticketCode !== null ? maskTicketCode(ci.ticketCode) : null,
      staffName: ci.staffName !== null ? REDACTED_VALUE : null,
    })),
  };
}
