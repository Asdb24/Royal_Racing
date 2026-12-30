import type { Currency, Locale, StandCode } from '@/modules/booking';

export type WaitlistStatus =
  | 'waiting'
  | 'offered'
  | 'claimed'
  | 'expired'
  | 'cancelled'
  | 'skipped_limit';

export type JoinWaitlistError =
  | {
      code:
        | 'SALES_CLOSED'
        | 'EMAIL_NOT_VERIFIED'
        | 'INVALID_SELECTION'
        | 'BALLOT_ONLY'
        | 'SEATS_AVAILABLE'
        | 'ALREADY_JOINED'
        | 'TOO_MANY_REQUESTS'
        | 'FORBIDDEN';
    }
  | { code: 'LIMIT_EXCEEDED'; limit: number; have: number };

export type LeaveWaitlistError = 'NOT_FOUND' | 'FORBIDDEN';

export type ClaimWaitlistError =
  | {
      code:
        | 'NOT_FOUND'
        | 'FORBIDDEN'
        | 'OFFER_EXPIRED'
        | 'SALES_CLOSED'
        | 'EMAIL_NOT_VERIFIED'
        | 'TOO_MANY_REQUESTS';
    }
  | { code: 'LIMIT_EXCEEDED'; limit: number; have: number };

export interface JoinWaitlistInput {
  userId: string;
  raceDayId: number;
  standId: number;
  quantity: number;
}

export interface LeaveWaitlistInput {
  userId: string;
  entryId: number;
}

export interface ClaimWaitlistOfferInput {
  userId: string;
  entryId: number;
  locale: Locale;
}

export interface JoinWaitlistValue {
  entryId: number;
  position: number;
}

export interface WaitlistEntryView {
  id: number;
  raceDayId: number;
  raceDaySlug: string;
  onDate: string;
  venueNameEn: string;
  venueNameJa: string | null;
  venueDirection: 'left' | 'right' | 'straight';
  standId: number;
  standCode: StandCode;
  quantity: number;
  status: WaitlistStatus;
  position: number | null;
  offeredPriceMinor: number | null;
  currency: Currency;
  offerExpiresAt: Date | null;
  orderCode: string | null;
  isDemo: boolean;
  createdAt: Date;
  resolvedAt: Date | null;
}

export interface StandWaitlistSummary {
  waitingCount: number;
  offeredCount: number;
  viewerEntry: WaitlistEntryView | null;
}

export type AdvanceStoppedReason =
  | 'empty_queue'
  | 'no_free_seats'
  | 'head_needs_more'
  | 'sales_closed'
  | 'ballot_only'
  | 'max_iterations';

export interface AdvanceStandResult {
  expiredOffers: number;
  offered: number;
  skippedLimit: number;
  cancelled: number;
  expiredWaiting: number;
  stoppedReason: AdvanceStoppedReason;
}

export interface AdvanceAllResult {
  standsProcessed: number;
  totalOffered: number;
  totalExpiredOffers: number;
}
