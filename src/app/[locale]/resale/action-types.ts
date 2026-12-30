import type { ResaleError } from '@/modules/resale';

export type HoldResaleFormErrorCode =
  | ResaleError
  | 'UNAUTHENTICATED'
  | 'INVALID_INPUT'
  | 'DEMO_RESET_IN_PROGRESS';

export interface HoldResaleFormState {
  attemptId: number;
  status: 'idle' | 'error';
  errorCode?: HoldResaleFormErrorCode;
  refreshRequired: boolean;
}

export const INITIAL_HOLD_RESALE_STATE: HoldResaleFormState = {
  attemptId: 0,
  status: 'idle',
  refreshRequired: false,
};

export const STALE_LISTING_ERRORS = new Set<HoldResaleFormErrorCode>([
  'LISTING_CURRENTLY_HELD',
  'LISTING_NOT_AVAILABLE',
  'SALES_CLOSED',
  'NOT_FOUND',
  'LIMIT_EXCEEDED',
  'EMAIL_NOT_VERIFIED',
  'SELF_PURCHASE_NOT_ALLOWED',
  'FORBIDDEN',
]);
