import type { CancelTicketError, TicketRefundQuote } from '@/modules/tickets';

export interface CancelTicketActionState {
  status: 'idle' | 'success' | 'amount_changed' | 'error';
  ticketCode: string | null;
  errorCode: CancelTicketError | 'INVALID_INPUT' | null;
  message: string | null;
  refundMinor: number | null;
  updatedQuote: TicketRefundQuote | null;
}

export const INITIAL_CANCEL_STATE: CancelTicketActionState = {
  status: 'idle',
  ticketCode: null,
  errorCode: null,
  message: null,
  refundMinor: null,
  updatedQuote: null,
};
