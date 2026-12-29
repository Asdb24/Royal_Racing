export interface DefaultBookingLimits {
  holdMinutes: number;
  holdExtensions: number;
  ticketsPerDay: number;
  salesCloseMinutes: number;
}

export const DEFAULT_BOOKING_LIMITS: DefaultBookingLimits = {
  holdMinutes: 10,
  holdExtensions: 2,
  ticketsPerDay: 6,
  salesCloseMinutes: 60,
};

export const BOOKING_LIMIT_BOUNDS = {
  holdMinutes: { min: 1, max: 120 },
  holdExtensions: { min: 0, max: 10 },
  ticketsPerDay: { min: 1, max: 20 },
  salesCloseMinutes: { min: 0, max: 1440 },
} as const;
