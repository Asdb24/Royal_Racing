import type { ResaleError } from '@/modules/resale';
import type { FormErrorItem } from '@/ui/form-error';

export interface SellTicketFormState {
  status: 'idle' | 'error';
  attemptId: number;
  errorCode: string | null;
  errors: FormErrorItem[];
  fieldErrors: Record<string, string>;
  values: { askPrice?: string };
}

export const INITIAL_SELL_TICKET_STATE: SellTicketFormState = {
  status: 'idle',
  attemptId: 0,
  errorCode: null,
  errors: [],
  fieldErrors: {},
  values: {},
};

export interface WithdrawResaleFormState {
  status: 'idle' | 'error' | 'success';
  attemptId: number;
  listingId: number | null;
  message: string | null;
  errorCode: string | null;
  errors: FormErrorItem[];
}

export const INITIAL_WITHDRAW_RESALE_STATE: WithdrawResaleFormState = {
  status: 'idle',
  attemptId: 0,
  listingId: null,
  message: null,
  errorCode: null,
  errors: [],
};

export type SellerResaleErrorKey =
  | 'INVALID_PRICE'
  | 'PRICE_ABOVE_ORIGINAL'
  | 'BUNDLE_RESALE_UNSUPPORTED'
  | 'LAST_TICKET_WITH_ADD_ONS'
  | 'TICKET_NOT_VALID'
  | 'TRANSFER_PENDING'
  | 'ALREADY_LISTED'
  | 'LISTING_CURRENTLY_HELD'
  | 'LISTING_NOT_AVAILABLE'
  | 'SALES_CLOSED'
  | 'EMAIL_NOT_VERIFIED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'TOO_MANY_REQUESTS';

export function toSellerErrorKey(error: ResaleError): SellerResaleErrorKey | 'INVALID_INPUT' {
  if (error === 'LIMIT_EXCEEDED' || error === 'SELF_PURCHASE_NOT_ALLOWED') return 'INVALID_INPUT';
  return error;
}

export function buildSellFieldError(
  prevState: SellTicketFormState,
  fieldId: string,
  fieldLabel: string,
  errorCode: string,
  message: string,
  askPrice: string,
): SellTicketFormState {
  return {
    status: 'error',
    attemptId: prevState.attemptId + 1,
    errorCode,
    errors: [{ fieldId, fieldLabel, message }],
    fieldErrors: { [fieldId]: message },
    values: { askPrice },
  };
}

export function buildSellFormError(
  prevState: SellTicketFormState,
  errorCode: string,
  message: string,
  askPrice: string,
): SellTicketFormState {
  return {
    status: 'error',
    attemptId: prevState.attemptId + 1,
    errorCode,
    errors: [{ message }],
    fieldErrors: {},
    values: { askPrice },
  };
}

export function sellPriceInputId(ticketCode: string): string {
  return `resale-ask-price-${ticketCode}`;
}
