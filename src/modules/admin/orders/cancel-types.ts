import type { Currency } from '../types';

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
  | 'NOT_DEAD' | 'REFUND_ALREADY_SUCCEEDED' | 'REFUND_STILL_PENDING'
  | 'LOOKUP_UNAVAILABLE' | 'MISSING_SEALED_TOKEN';
