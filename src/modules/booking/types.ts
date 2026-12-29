export type Locale = 'en' | 'ja' | 'vi';
export type StandCode = 'bend' | 'main' | 'finish' | 'standing';
export type StandKind = 'reserved' | 'general';
export type SeatType = 'standard' | 'wheelchair' | 'companion';
export type Currency = 'USD' | 'JPY';
export type SeatState = 'free' | 'held' | 'sold' | 'mine';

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
  items: HeldOrderItem[];
}

export type SalesStatus = 'on_sale' | 'closed' | 'cancelled' | 'finished';

export type HoldError =
  | { code: 'SEATS_TAKEN'; seatIds: number[] }
  | { code: 'LIMIT_EXCEEDED'; limit: number; have: number }
  | {
      code:
        | 'SALES_CLOSED'
        | 'EMAIL_NOT_VERIFIED'
        | 'INVALID_SELECTION'
        | 'COMPANION_NEEDS_WHEELCHAIR'
        | 'SOLD_OUT'
        | 'TOO_MANY_REQUESTS';
    };

export type ExtendHoldError = 'NOT_FOUND' | 'EXPIRED' | 'NO_EXTENSIONS_LEFT';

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
}
