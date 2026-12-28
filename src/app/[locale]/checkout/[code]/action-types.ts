import type { CheckoutError, Gateway } from '@/modules/payments';

export interface CheckoutFormValues {
  gateway: Gateway;
  companyName: string;
  address: string;
  taxId: string;
  addOns: Record<string, number>;
}

export interface CheckoutActionState {
  status: 'idle' | 'error';
  errorCode: CheckoutError | 'INVALID_INPUT' | null;
  message: string | null;
  fieldErrors: Record<string, string>;
  values: CheckoutFormValues | null;
}

export const INITIAL_CHECKOUT_STATE: CheckoutActionState = {
  status: 'idle',
  errorCode: null,
  message: null,
  fieldErrors: {},
  values: null,
};

export interface ExtendHoldActionState {
  status: 'idle' | 'success' | 'error';
  message: string | null;
  expiresAtIso: string | null;
}

export const INITIAL_EXTEND_HOLD_STATE: ExtendHoldActionState = {
  status: 'idle',
  message: null,
  expiresAtIso: null,
};
