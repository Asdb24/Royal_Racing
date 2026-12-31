export type Locale = 'en' | 'ja' | 'vi';
export type StandCode = 'bend' | 'main' | 'finish' | 'standing';
export type StandKind = 'reserved' | 'general';
export type SeatType = 'standard' | 'wheelchair' | 'companion';
export type Currency = 'USD' | 'JPY';
export type SeatState = 'free' | 'held' | 'sold' | 'mine' | 'waitlist_held';

export type Result<T, E> =
  | { ok: true; value: T }
  | { ok: false; error: E };

export interface SeatSpec {
  block: 1 | 2 | 3 | 4;
  row: string;
  number: number;
  type: SeatType;
}

export interface BookingLimits {
  holdMinutes: number;
  ticketsPerDay: number;
  salesCloseMinutes: number;
  holdExtensions: number;
}

export interface HeldOrderItem {
  raceDayId?: number;
  seatId: number;
  standCode: StandCode;
  row: string;
  number: number;
  priceMinor: number;
}

export interface HeldOrder {
  orderId: number;
  code: string;
  expiresAt: Date;
  totalMinor: number;
  currency: Currency;
  packageId?: number | null;
  resaleListingId?: number | null;
  items: HeldOrderItem[];
}

export interface HoldPackageSeatsInput {
  userId: string;
  packageId: number;
  seatIds: readonly number[];
  locale: Locale;
}

export interface HeldPackageOrder extends HeldOrder {
  packageId: number;
  raceDayIds: number[];
}

export type HoldPackageError =
  | { code: 'EMAIL_NOT_VERIFIED' }
  | { code: 'FORBIDDEN' }
  | { code: 'INVALID_SELECTION' }
  | { code: 'COMPANION_NEEDS_WHEELCHAIR' }
  | { code: 'PACKAGE_UNAVAILABLE' }
  | { code: 'BALLOT_ONLY'; raceDayId: number }
  | { code: 'WAITLIST_ACTIVE'; standIds: number[] }
  | { code: 'SALES_CLOSED'; raceDayId: number }
  | { code: 'LIMIT_EXCEEDED'; limit: number; raceDayId: number; have: number }
  | { code: 'TOO_MANY_REQUESTS' }
  | { code: 'SEATS_TAKEN'; conflicts: Array<{ raceDayId: number; seatIds: number[] }> };

export type SalesStatus = 'on_sale' | 'closed' | 'cancelled' | 'finished' | 'ballot_only';

export type HoldError =
  | { code: 'SEATS_TAKEN'; seatIds: number[] }
  | { code: 'WAITLIST_ACTIVE'; standIds: number[] }
  | { code: 'LIMIT_EXCEEDED'; limit: number; have: number }
  | { code: 'BALLOT_ONLY'; lotteryId: number; status: 'scheduled' | 'open' | 'claim_window' }
  | {
      code:
        | 'SALES_CLOSED'
        | 'EMAIL_NOT_VERIFIED'
        | 'INVALID_SELECTION'
        | 'COMPANION_NEEDS_WHEELCHAIR'
        | 'SOLD_OUT'
        | 'TOO_MANY_REQUESTS';
    };

export interface RaceDayAvailabilityBallot {
  id: number;
  status: 'scheduled' | 'open' | 'claim_window' | 'completed' | 'cancelled';
  registrationOpensAt: string;
  registrationClosesAt: string;
  claimEndsAt: string | null;
  seedCommitment: string;
  viewerEntry: {
    id: number;
    standId: number;
    standCode: StandCode;
    quantity: number;
    status: 'submitted' | 'withdrawn' | 'won' | 'lost' | 'claimed' | 'expired' | 'cancelled';
    claimExpiresAt: string | null;
  } | null;
}

export type ExtendHoldError = 'NOT_FOUND' | 'EXPIRED' | 'NO_EXTENSIONS_LEFT' | 'BALLOT_ACTIVE';

export interface StandSeat {
  id: number;
  row: string;
  number: number;
  block: number;
  type: SeatType;
  state: SeatState;
}

export interface StandAvailability {
  standCode: StandCode;
  free: number;
  wheelchairFree: number;
  priceMinor: number;
  currency: Currency;
  waitlistCount: number;
  hasWaitlist: boolean;
}
